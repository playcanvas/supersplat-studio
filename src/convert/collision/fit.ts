// The starting include volume of a generated collision: the splats' gaussians, in the collision
// node's space, that survive the cluster filter from the seed, and the box around their centres.

import {
    bakeTransform,
    concatSource,
    createChunkDataPool,
    getInputFormat,
    materializeToDataTable,
    processSource,
    processSourceBridged,
    readFile,
    selectLod,
    Transform
} from '@playcanvas/splat-transform';
import type { ChunkSource, ChunkDataPool, DeviceCreator, ReadFileSystem } from '@playcanvas/splat-transform';
import { Quat, Vec3 } from 'playcanvas';

/** A splat's file in the project folder, and where its node puts it in the collision node's space. */
type FitSplat = {
    path: string;
    /** The version its url names (a proxy's, made again), which says it changed though its path didn't. */
    version?: string;
    /** Its node's transform in the collision node's space: translation, rotation (a quaternion) and uniform scale. */
    transform: { translation: number[]; rotation: number[]; scale: number };
};

/** The box a fit found, in the collision node's space. */
type FitBox = { min: number[]; max: number[] };

// a streamed SOG's finest level with at most this many gaussians, else its coarsest: the fit's a
// rough estimate, so it reads few
const FIT_MAX_GAUSSIANS = 2_000_000;

/**
 * The level of detail to read: the finest with at most `max` gaussians, else the coarsest.
 *
 * @param counts - Each level's gaussians, finest first.
 * @param max - The most to read.
 * @returns The level.
 */
const pickLod = (counts: readonly number[], max: number) => {
    const fits = counts.findIndex((count) => count <= max);
    return fits >= 0 ? fits : counts.indexOf(Math.min(...counts));
};

// One splat, its gaussians in the collision node's space
const readSplat = async (
    fileSystem: ReadFileSystem,
    splat: FitSplat,
    maxGaussians: number,
    pool: ChunkDataPool,
    opened: ChunkSource[]
) => {
    const sources = await readFile({ filename: splat.path, inputFormat: getInputFormat(splat.path), fileSystem });
    opened.push(...sources);
    let source = sources[0];
    if (source.meta.numLods > 1) {
        source = selectLod(source, pickLod(source.meta.lodCounts, maxGaussians));
        opened.push(source);
    }
    // moved by its node's transform, then baked: its data in the collision node's space, which
    // splat-transform takes as engine space. (Baking into the transform's inverse would put the data
    // there too, but leave it marked as in that space, which voxelising and the cluster filter undo.)
    const { translation, rotation, scale } = splat.transform;
    const placed = await processSource(
        source,
        [
            { kind: 'scale', value: scale },
            { kind: 'rotate', value: new Quat(...rotation).getEulerAngles() },
            { kind: 'translate', value: new Vec3(...translation) }
        ],
        pool
    );
    opened.push(placed);
    return bakeTransform(placed, Transform.IDENTITY);
};

/**
 * The splats' gaussians together, in the collision node's space, each streamed SOG at its finest
 * level with at most `maxGaussians`. Every source opened is added to `opened`, for closing.
 *
 * @param fileSystem - The project folder.
 * @param splats - The splats.
 * @param maxGaussians - The most a streamed SOG's level is to have.
 * @param pool - The chunk pool.
 * @param opened - The sources opened.
 * @returns The gaussians, or null for no splats.
 */
const readSplats = async (
    fileSystem: ReadFileSystem,
    splats: FitSplat[],
    maxGaussians: number,
    pool: ChunkDataPool,
    opened: ChunkSource[]
) => {
    const sources: ChunkSource[] = [];
    for (const splat of splats) sources.push(await readSplat(fileSystem, splat, maxGaussians, pool, opened));
    if (!sources.length) return null;
    return sources.length === 1 ? sources[0] : concatSource(sources, pool);
};

/**
 * Fits a box to the splats' gaussians that survive the cluster filter from the seed, slightly
 * padded.
 *
 * @param fileSystem - The project folder.
 * @param splats - The splats.
 * @param seed - The seed, in the collision node's space.
 * @param createDevice - Makes the GPU device the cluster filter runs on.
 * @returns The box, or null when no gaussian is left.
 */
const fitBox = async (
    fileSystem: ReadFileSystem,
    splats: FitSplat[],
    seed: number[],
    createDevice: DeviceCreator
): Promise<FitBox | null> => {
    const pool = createChunkDataPool();
    const opened: ChunkSource[] = [];
    try {
        const all = await readSplats(fileSystem, splats, FIT_MAX_GAUSSIANS, pool, opened);
        if (!all) return null;
        const kept = await processSourceBridged(all, [{ kind: 'filterCluster', seed: new Vec3(...seed) }], pool, {
            createDevice
        });
        opened.push(kept);
        const table = await materializeToDataTable(kept, pool, new Set(['position']));
        if (!table.numRows) return null;
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        ['x', 'y', 'z'].forEach((name, axis) => {
            for (const v of table.getColumnByName(name)!.data) {
                if (v < min[axis]) min[axis] = v;
                if (v > max[axis]) max[axis] = v;
            }
        });
        // a twentieth of its size more on every side, so the edges' gaussians are well inside
        const pad = min.map((lo, axis) => Math.max((max[axis] - lo) * 0.05, 0.05));
        return { min: min.map((v, axis) => v - pad[axis]), max: max.map((v, axis) => v + pad[axis]) };
    } finally {
        for (const source of opened.reverse()) await source.close().catch(() => undefined);
    }
};

export type { FitBox, FitSplat };
export { fitBox, pickLod, readSplats };
