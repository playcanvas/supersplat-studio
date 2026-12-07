/**
 * The conversion stages, run one per worker (see streamed-sog.worker.ts). Copied from
 * superspl.at's converter (super-splat-server app/lib/streamed-sog), with Studio's SOG stage added:
 *
 *   prepare   input (any format) -> lod0.ply: filtered and Morton-ordered
 *   decimate  lod{n-1}.ply -> lod{n}.ply: adaptive decimation to half
 *   write     lod0.ply … lodN.ply -> <name>/lod-meta.json (or <name>.zip)
 *   sog       input (any format) -> <name>.sog, in one stage (Studio)
 */

import {
    ZipFileSystem,
    createChunkDataPool,
    decimateSourceAdaptive,
    getInputFormat,
    processSourceBridged,
    readFile,
    readPly,
    selectLod,
    stackLods,
    writeLodSource,
    writeSource
} from '@playcanvas/splat-transform';
import type { ChunkSource, DeviceCreator, FileSystem, ProcessAction, Writer } from '@playcanvas/splat-transform';

import { BrowserFileSystem } from '../browser-file-system';
import type { DirectoryFileSystem } from '../directory-file-system';
import { splitPath } from '../directory-file-system';

import { OPACITY_CUTOFF, levelFilename } from './plan';
import type { OutputKind } from './plan';

/** Streamed SOG settings: the splat-transform CLI defaults the server uses. */
const LOD_WRITE_OPTIONS = {
    iterations: 10,
    chunkCount: 512,
    chunkExtent: 16,
    chunkMin: 8
};

export type StageRequest =
    | { kind: 'prepare'; input: File }
    | { kind: 'decimate'; level: number; targetCount: number }
    | { kind: 'write'; name: string; output: OutputKind; levels: number }
    | { kind: 'sog'; input: File; name: string };

/** SOG settings: the splat-transform CLI defaults superspl.at's Convert tab uses. */
const SOG_WRITE_OPTIONS = { iterations: 10 };

export type StageOutcome = {
    /** Gaussians written (prepare and decimate). */
    count?: number;
    bytes: number;
};

export type StageContext = {
    /** The job's temp folder (job.json and the level PLYs). */
    tempFs: DirectoryFileSystem;
    /** The working folder the user picked (where the output goes). */
    workingFs: DirectoryFileSystem;
    createDevice: DeviceCreator;
};

export const PREPARE_ACTIONS: ProcessAction[] = [
    { kind: 'filterNaN' },
    { kind: 'filterByValue', columnName: 'opacity', comparator: 'gt', value: OPACITY_CUTOFF },
    { kind: 'mortonOrder' }
];

// Counts bytes passed through every writer the wrapped filesystem creates.
class CountingFileSystem implements FileSystem {
    bytes = 0;

    constructor(private readonly inner: FileSystem) {}

    async createWriter(filename: string): Promise<Writer> {
        const writer = await this.inner.createWriter(filename);
        return {
            get bytesWritten() {
                return writer.bytesWritten;
            },
            write: async (data: Uint8Array) => {
                await writer.write(data);
                this.bytes += data.length;
            },
            close: () => writer.close(),
            abort: () => writer.abort()
        };
    }

    mkdir(path: string): Promise<void> {
        return this.inner.mkdir(path);
    }
}

// writeLodSource resolves output paths with `pathe`, producing absolute-looking
// names ('/lod-meta.json'); zip entry names must be relative.
class RelativePathFileSystem implements FileSystem {
    constructor(private readonly inner: FileSystem) {}

    createWriter(filename: string): Writer | Promise<Writer> {
        return this.inner.createWriter(splitPath(filename).join('/'));
    }

    mkdir(path: string): Promise<void> {
        return this.inner.mkdir(splitPath(path).join('/'));
    }
}

const closeAll = async (sources: ChunkSource[]) => {
    for (const source of [...sources].reverse()) {
        await source.close().catch(() => undefined);
    }
};

const writeLevel = async (
    ctx: StageContext,
    level: number,
    source: ChunkSource,
    pool: ReturnType<typeof createChunkDataPool>
): Promise<StageOutcome> => {
    const fs = new CountingFileSystem(ctx.tempFs);
    await writeSource(
        {
            filename: levelFilename(level),
            outputFormat: 'ply',
            source,
            pool,
            options: {},
            createDevice: ctx.createDevice
        },
        fs
    );
    return { count: source.meta.numGaussians, bytes: fs.bytes };
};

const prepare = async (input: File, ctx: StageContext): Promise<StageOutcome> => {
    const pool = createChunkDataPool();
    const opened: ChunkSource[] = [];
    try {
        const sources = await readFile({
            filename: input.name,
            inputFormat: getInputFormat(input.name),
            options: { lodSelect: [] },
            params: [],
            fileSystem: new BrowserFileSystem(input)
        });
        opened.push(...sources);
        if (sources.length !== 1) {
            throw new Error(`Expected one scene in ${input.name}, found ${sources.length}`);
        }
        let source = sources[0];
        // multi-LOD inputs (streamed SOG, LCC): rebuild the levels from the finest
        if (source.meta.numLods > 1) {
            source = selectLod(source, 0);
            opened.push(source);
        }
        source = await processSourceBridged(source, PREPARE_ACTIONS, pool);
        opened.push(source);
        if (source.meta.numGaussians === 0) {
            throw new Error('No gaussians left after removing invalid and transparent splats');
        }
        return await writeLevel(ctx, 0, source, pool);
    } finally {
        await closeAll(opened);
    }
};

const decimate = async (level: number, targetCount: number, ctx: StageContext): Promise<StageOutcome> => {
    const pool = createChunkDataPool();
    const above = await readPly(await ctx.tempFs.createSource(levelFilename(level - 1)), pool);
    // the decimated source owns `above` and closes it (also on failure)
    const decimated = await decimateSourceAdaptive(above, pool, {
        targetCount,
        createDevice: ctx.createDevice,
        spill: {
            writeFs: ctx.tempFs,
            readFs: ctx.tempFs,
            scratchDir: 'spill',
            remove: (path) => ctx.tempFs.remove(path)
        }
    });
    try {
        return await writeLevel(ctx, level, decimated, pool);
    } finally {
        await decimated.close();
        await ctx.tempFs.remove('spill');
    }
};

const write = async (name: string, output: OutputKind, levels: number, ctx: StageContext): Promise<StageOutcome> => {
    const pool = createChunkDataPool();
    const sources: ChunkSource[] = [];
    try {
        for (let level = 0; level <= levels; level++) {
            sources.push(await readPly(await ctx.tempFs.createSource(levelFilename(level)), pool));
        }
    } catch (error) {
        await closeAll(sources);
        throw error;
    }
    // closing the stack closes every level
    const mainSource = sources.length === 1 ? sources[0] : stackLods(sources);
    try {
        if (output === 'zip') {
            const zipWriter = await ctx.workingFs.createWriter(`${name}.zip`);
            try {
                const zipFs = new ZipFileSystem(zipWriter);
                await writeLodSource(
                    {
                        ...LOD_WRITE_OPTIONS,
                        filename: '/lod-meta.json',
                        mainSource,
                        envSource: null,
                        createDevice: ctx.createDevice
                    },
                    new RelativePathFileSystem(zipFs)
                );
                await zipFs.close();
            } catch (error) {
                await zipWriter.abort();
                throw error;
            }
            return { bytes: zipWriter.bytesWritten };
        }

        const fs = new CountingFileSystem(ctx.workingFs);
        await writeLodSource(
            {
                ...LOD_WRITE_OPTIONS,
                filename: `/${name}/lod-meta.json`,
                mainSource,
                envSource: null,
                createDevice: ctx.createDevice
            },
            fs
        );
        return { bytes: fs.bytes };
    } finally {
        await mainSource.close();
    }
};

// Studio: an input converted to one SOG file in the working folder. Only invalid splats are
// dropped; the CLI keeps the rest
const sog = async (input: File, name: string, ctx: StageContext): Promise<StageOutcome> => {
    const pool = createChunkDataPool();
    const opened: ChunkSource[] = [];
    try {
        const sources = await readFile({
            filename: input.name,
            inputFormat: getInputFormat(input.name),
            options: { lodSelect: [] },
            params: [],
            fileSystem: new BrowserFileSystem(input)
        });
        opened.push(...sources);
        if (sources.length !== 1) {
            throw new Error(`Expected one scene in ${input.name}, found ${sources.length}`);
        }
        let source = sources[0];
        if (source.meta.numLods > 1) {
            source = selectLod(source, 0);
            opened.push(source);
        }
        source = await processSourceBridged(source, [{ kind: 'filterNaN' }], pool);
        opened.push(source);
        const fs = new CountingFileSystem(ctx.workingFs);
        await writeSource(
            {
                filename: `${name}.sog`,
                // one .sog file; 'sog' is the unbundled meta.json and images
                outputFormat: 'sog-bundle',
                source,
                pool,
                options: SOG_WRITE_OPTIONS,
                createDevice: ctx.createDevice
            },
            fs
        );
        return { count: source.meta.numGaussians, bytes: fs.bytes };
    } finally {
        await closeAll(opened);
    }
};

export const runStage = (request: StageRequest, ctx: StageContext): Promise<StageOutcome> => {
    switch (request.kind) {
        case 'prepare':
            return prepare(request.input, ctx);
        case 'decimate':
            return decimate(request.level, request.targetCount, ctx);
        case 'write':
            return write(request.name, request.output, request.levels, ctx);
        case 'sog':
            return sog(request.input, request.name, ctx);
    }
};
