/**
 * Streamed-SOG job model: the stages, their order, and the job.json record
 * that makes a job resumable. Mirrors the server's compressPlyToSsog
 * (pipeline/jobs/gpu-jobs/gsplat-compress.js): halve the gaussian count with
 * adaptive decimation until under 1M, then write every level as one streamed SOG.
 *
 * Pure logic only; file IO lives in job-store.ts.
 */

/** Stop decimating once a level has fewer gaussians than this. */
export const MIN_LOD_GAUSSIANS = 1_000_000;

/** Keep gaussians with opacity above 1/255, matching the server pipeline. */
export const OPACITY_CUTOFF = 1 / 255;

export const JOB_FILENAME = 'job.json';
export const JOB_VERSION = 1;

/** Prefix of the per-job folder holding job.json and the level PLYs. */
export const TEMP_DIR_PREFIX = 'supersplat-temp-';

/** Inputs the prepare stage reads (single-file formats; streamed SOG and LCC folders come later). */
export const STREAMED_SOG_INPUT_EXTENSIONS = ['.ply', '.sog', '.ksplat', '.splat', '.spz'];

export const isStreamedSogInput = (filename: string): boolean =>
    STREAMED_SOG_INPUT_EXTENSIONS.some((extension) => filename.toLowerCase().endsWith(extension));

export type OutputKind = 'folder' | 'zip';

export type Stage = { kind: 'prepare' } | { kind: 'decimate'; level: number } | { kind: 'write' };

export type StageResult = {
    /** Gaussians in the stage's output level (prepare and decimate only). */
    count?: number;
    /** Bytes written by the stage. */
    bytes: number;
    durationMs: number;
    /** splat-transform version that ran the stage. */
    splatTransform: string;
};

export type InputIdentity = {
    name: string;
    size: number;
    lastModified: number;
};

export type Job = {
    version: typeof JOB_VERSION;
    /** Unique across folders: keys the job's saved record in this browser and the lock that keeps it to one tab. */
    id: string;
    /** Output name; also names the temp folder (`supersplat-temp-<name>`). */
    name: string;
    input: InputIdentity;
    output: OutputKind;
    createdAt: string;
    /**
     * Set before the write stage first creates its output, so cancel and retry
     * only ever delete output this job created.
     */
    outputStarted: boolean;
    /** Leave the temp folder (job.json and the level PLYs) in place when the job finishes. */
    keepWorkFiles?: boolean;
    /** Finished stages, keyed by stageKey(). */
    finished: Record<string, StageResult>;
};

export const stageKey = (stage: Stage): string => (stage.kind === 'decimate' ? `lod${stage.level}` : stage.kind);

export const levelFilename = (level: number): string => `lod${level}.ply`;

export const tempDirName = (name: string): string => `${TEMP_DIR_PREFIX}${name}`;

export const outputPath = (job: Pick<Job, 'name' | 'output'>): string =>
    job.output === 'zip' ? `${job.name}.zip` : job.name;

/** Decimated levels below lod0 for a lod0 of `count` gaussians: ceil(log2(count / 1M)). */
export const lodLevelCount = (count: number): number =>
    count > MIN_LOD_GAUSSIANS ? Math.ceil(Math.log2(count / MIN_LOD_GAUSSIANS)) : 0;

/** Gaussian count of each finished level file, lod0 first; stops at the first unfinished level. */
export const levelCounts = (job: Job): number[] => {
    const counts: number[] = [];
    const lod0 = job.finished.prepare?.count;
    if (lod0 === undefined) {
        return counts;
    }
    counts.push(lod0);
    for (let level = 1; ; level++) {
        const count = job.finished[`lod${level}`]?.count;
        if (count === undefined) {
            return counts;
        }
        counts.push(count);
    }
};

/**
 * Every stage of the job in order. Before prepare has run, the level count
 * comes from `estimatedLod0Count` (the input header's count, before filtering).
 */
export const plannedStages = (job: Job, estimatedLod0Count?: number): Stage[] => {
    const lod0 = job.finished.prepare?.count ?? estimatedLod0Count ?? 0;
    const stages: Stage[] = [{ kind: 'prepare' }];
    for (let level = 1; level <= lodLevelCount(lod0); level++) {
        stages.push({ kind: 'decimate', level });
    }
    stages.push({ kind: 'write' });
    return stages;
};

/** The next stage to run, or null when the job is complete. */
export const nextStage = (job: Job): Stage | null =>
    plannedStages(job).find((stage) => !job.finished[stageKey(stage)]) ?? null;

/** Target gaussian count for decimating to `level`: half of the level above, as the server's 50%. */
export const decimateTarget = (job: Job, level: number): number => {
    const above = levelCounts(job)[level - 1];
    if (above === undefined) {
        throw new Error(`Level ${level - 1} has not been built`);
    }
    return Math.round(above / 2);
};

export const identityOf = (file: File): InputIdentity => ({
    name: file.name,
    size: file.size,
    lastModified: file.lastModified
});

export const sameInput = (a: InputIdentity, b: InputIdentity): boolean =>
    a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;

/**
 * Drop finished records from the first level that failed verification onward:
 * every later level was built from it.
 */
export const invalidateFromLevel = (job: Job, level: number): Job => {
    const finished: Record<string, StageResult> = {};
    for (const stage of plannedStages(job)) {
        const key = stageKey(stage);
        const stageLevel = stage.kind === 'prepare' ? 0 : stage.kind === 'decimate' ? stage.level : Infinity;
        if (stageLevel >= level) {
            break;
        }
        if (job.finished[key]) {
            finished[key] = job.finished[key];
        }
    }
    return { ...job, finished };
};

export const parseJob = (text: string): Job => {
    const job = JSON.parse(text) as Job;
    if (job?.version !== JOB_VERSION || typeof job.name !== 'string' || typeof job.finished !== 'object') {
        throw new Error('Unrecognised streamed SOG job file');
    }
    // jobs started before ids existed: the name is unique within its folder
    return typeof job.id === 'string' ? job : { ...job, id: job.name };
};
