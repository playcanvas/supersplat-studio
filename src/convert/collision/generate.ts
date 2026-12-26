// A generated collision's voxels, as the monorepo's job makes them: the splats' gaussians in the
// collision node's space, kept inside the include volume and outside the exclude, then the cluster
// connected to the seed, voxelised, filled and carved for the kind of scene from the seed. Its
// lighting (format v2) is the colour of what's voxelised, and a distant map of all the splats show.

import {
    createChunkDataPool,
    dataTableToChunkSource,
    materializeToDataTable,
    processDataTable,
    processSourceBridged,
    writeVoxel
} from '@playcanvas/splat-transform';
import type {
    ChunkSource,
    DataTable,
    DeviceCreator,
    FileSystem,
    ReadFileSystem,
    WriteVoxelOptions
} from '@playcanvas/splat-transform';
import { shapeContains } from '@playcanvas/supersplat-viewer/settings';
import type { VolumeShape } from '@playcanvas/supersplat-viewer/settings';
import { Vec3 } from 'playcanvas';

import type { SceneType } from '../../scene/studio-file';

import { readSplats } from './fit';
import type { FitSplat } from './fit';

/** One of a volume's shapes, and the matrix (16 numbers, column major) from the collision node's space into its node's. */
type ShapeIn = { shape: VolumeShape; matrix: number[] };

/** What a generation reads and writes: everything that decides its voxels. */
type Generation = {
    splats: FitSplat[];
    /** The include volume's shapes: only gaussians inside one are kept. */
    include?: ShapeIn[];
    /** The exclude volume's shapes: gaussians inside one go. */
    exclude?: ShapeIn[];
    scene: SceneType;
    seed: number[];
};

// a streamed SOG's finest level with at most this many gaussians, else its coarsest, as the
// monorepo's job reads one
const GENERATE_MAX_GAUSSIANS = 10_000_000;

// the monorepo's voxels: 5 cm, solid from 10% opacity
const VOXEL_RESOLUTION = 0.05;
const OPACITY_CUTOFF = 0.1;

// how each kind of scene is filled and carved, as the monorepo's job does
const SCENE_OPTIONS: Record<SceneType, Partial<WriteVoxelOptions>> = {
    // sealed from outside, then carved to where a person can stand
    indoor: { navExteriorRadius: 1.6, navCapsule: { height: 1.6, radius: 0.2 } },
    // filled up from the ground, then carved
    outdoor: { floorFill: true, floorFillDilation: 1.6, navCapsule: { height: 1.6, radius: 0.2 } },
    // one thing, with a smaller capsule
    object: { navCapsule: { height: 0.4, radius: 0.2 } }
};

// whether a point in the collision node's space is inside any of a volume's shapes
const inside = (shapes: ShapeIn[], x: number, y: number, z: number) =>
    shapes.some(({ shape, matrix: m }) =>
        shapeContains(
            shape,
            m[0] * x + m[4] * y + m[8] * z + m[12],
            m[1] * x + m[5] * y + m[9] * z + m[13],
            m[2] * x + m[6] * y + m[10] * z + m[14]
        )
    );

// The gaussians whose centres are inside the include volume (if any) and outside the exclude (if any)
const withinVolumes = (table: DataTable, include?: ShapeIn[], exclude?: ShapeIn[]) => {
    if (!include && !exclude) return table;
    const [xs, ys, zs] = ['x', 'y', 'z'].map((name) => table.getColumnByName(name)!.data);
    const rows: number[] = [];
    for (let i = 0; i < table.numRows; i++) {
        const [x, y, z] = [xs[i], ys[i], zs[i]];
        if ((!include || inside(include, x, y, z)) && !(exclude && inside(exclude, x, y, z))) rows.push(i);
    }
    return table.clone({ rows });
};

/**
 * Generates a collision's voxel pair.
 *
 * @param fileSystem - The project folder, read from and written to.
 * @param generation - What it's generated from.
 * @param filename - The .voxel.json's path in the folder; the .voxel.bin and .voxel.light.bin go beside it.
 * @param createDevice - Makes the GPU device the cluster filter and voxelising run on.
 * @param onStep - Called with each of its own steps, in words; splat-transform's steps log.
 */
const generateVoxels = async (
    fileSystem: FileSystem & ReadFileSystem,
    generation: Generation,
    filename: string,
    createDevice: DeviceCreator,
    onStep: (step: string) => void = () => undefined
) => {
    const pool = createChunkDataPool();
    const opened: ChunkSource[] = [];
    try {
        onStep('Reading the splats');
        const all = await readSplats(fileSystem, generation.splats, GENERATE_MAX_GAUSSIANS, pool, opened);
        if (!all) throw new Error('it has no splats to be generated from');
        // voxelising reads positions, rotations, scales and opacities, and the lighting only the
        // colour's first band, so the rest go before reading
        const shown = await processSourceBridged(all, [{ kind: 'filterBands', value: 0 }], pool);
        opened.push(shown);
        let table = await materializeToDataTable(shown, pool, new Set(['position', 'geometric', 'color']));
        if (generation.include || generation.exclude) onStep('Keeping what’s inside its volumes');
        table = withinVolumes(table, generation.include, generation.exclude);
        if (!table.numRows) throw new Error('no gaussians are inside its include volume and outside its exclude');
        const [x, y, z] = generation.seed;
        table = await processDataTable(table, [{ kind: 'filterCluster', seed: new Vec3(x, y, z) }], { createDevice });
        if (!table.numRows) throw new Error('no gaussians are connected to its seed');
        await writeVoxel(
            {
                filename,
                format: '2',
                dataTable: table,
                // the lighting's colour from the gaussians voxelised, row for row
                lightingSource: { source: dataTableToChunkSource(table), pool },
                // and its distant map from all the splats show, not only what the volumes and the
                // cluster filter keep
                distantSource: shown,
                voxelResolution: VOXEL_RESOLUTION,
                opacityCutoff: OPACITY_CUTOFF,
                createDevice,
                navSeed: { x, y, z },
                ...SCENE_OPTIONS[generation.scene]
            },
            fileSystem
        );
    } finally {
        for (const source of opened.reverse()) await source.close().catch(() => undefined);
    }
};

export type { Generation, ShapeIn };
export { generateVoxels };
