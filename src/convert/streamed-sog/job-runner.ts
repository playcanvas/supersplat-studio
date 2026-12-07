/**
 * Page-side sequencer for streamed-SOG jobs. Each stage runs in a fresh
 * dedicated worker (streamed-sog.worker.ts), which is terminated afterwards
 * so the next stage starts with the previous one's memory and GPU device
 * released. job.json is rewritten after every finished stage, so a job can
 * be paused (abort the signal), closed, and resumed from the next stage.
 *
 * Data safety: the runner only ever deletes things this job created: its temp
 * folder (holding job.json), and its output once job.outputStarted records
 * that the write stage created it. Names are chosen not to collide with the
 * user's files (chooseJobName).
 */

import type { LogEvent } from '@playcanvas/splat-transform';

import { DirectoryFileSystem } from '../directory-file-system';

import { chooseJobName, firstInvalidLevel, readJob, removeSwapFiles, writeJob } from './job-store';
import {
    JOB_VERSION,
    decimateTarget,
    identityOf,
    invalidateFromLevel,
    levelCounts,
    nextStage,
    outputPath,
    plannedStages,
    sameInput,
    stageKey,
    tempDirName
} from './plan';
import type { Job, OutputKind, Stage, StageResult } from './plan';
import type { StageOutcome, StageRequest } from './stages';
import type { StageWorkerMessage, StageWorkerRequest, StageWorkerStop } from './worker-protocol';

export type JobEvent =
    | { type: 'stage-start'; stage: Stage; index: number; total: number }
    | { type: 'stage-progress'; stage: Stage; event: LogEvent }
    | { type: 'stage-done'; stage: Stage; result: StageResult; job: Job }
    /** job.json was rewritten outside a stage, e.g. damaged levels were invalidated. */
    | { type: 'job-updated'; job: Job }
    | { type: 'job-done'; job: Job };

/** The subset of Worker the runner uses (injectable for tests). */
export type StageWorker = {
    postMessage(message: StageWorkerRequest | StageWorkerStop): void;
    terminate(): void;
    onmessage: ((event: MessageEvent<StageWorkerMessage>) => void) | null;
    onerror: ((event: ErrorEvent) => void) | null;
};

/** Thrown by runJob when its signal aborts (pause); the job resumes from its next stage. */
export class JobPausedError extends Error {
    constructor() {
        super('Paused');
        this.name = 'JobPausedError';
    }
}

/** Another tab is already running (or cancelling) this job. */
export class JobLockedError extends Error {
    constructor(name: string) {
        super(`'${name}' is already being converted in another tab`);
        this.name = 'JobLockedError';
    }
}

export const createStageWorker = (): StageWorker =>
    new Worker(new URL('./streamed-sog.worker.ts', import.meta.url), { type: 'module' }) as unknown as StageWorker;

const LOCK_PREFIX = 'supersplat-streamed-sog:';

const webLocks = () => (typeof navigator === 'undefined' ? undefined : navigator.locks);

// Hold a Web Lock per job (by id) while it runs or is cancelled, so two tabs
// never work on the same job. Without navigator.locks (tests) run unguarded.
const withJobLock = async <T>(id: string, name: string, body: () => Promise<T>): Promise<T> => {
    const locks = webLocks();
    if (!locks) {
        return body();
    }
    return locks.request(`${LOCK_PREFIX}${id}`, { ifAvailable: true }, (lock) => {
        if (!lock) {
            throw new JobLockedError(name);
        }
        return body();
    });
};

// Choosing a job's name and writing its job.json happen under one lock for
// the whole origin, so two tabs starting at once can't both take the same
// free name. (A different prefix from the job locks, which heldJobIds lists.)
const withCreateLock = async <T>(body: () => Promise<T>): Promise<T> => {
    const locks = webLocks();
    return locks ? locks.request('supersplat-streamed-sog-create', body) : body();
};

/** Ids of the jobs some tab is running or cancelling right now. */
export const heldJobIds = async (): Promise<Set<string>> => {
    const held = (await webLocks()?.query())?.held ?? [];
    return new Set(
        held.flatMap((lock) => (lock.name?.startsWith(LOCK_PREFIX) ? [lock.name.slice(LOCK_PREFIX.length)] : []))
    );
};

export type CreateJobOptions = {
    workingDir: FileSystemDirectoryHandle;
    input: File;
    output: OutputKind;
    /** Leave the work files (job.json and the level PLYs) in place when the job finishes. */
    keepWorkFiles?: boolean;
};

/** Start a new job: choose a free name and record job.json in its temp folder. */
export const createJob = async ({ workingDir, input, output, keepWorkFiles = false }: CreateJobOptions): Promise<Job> =>
    withCreateLock(async () => {
        const workingFs = new DirectoryFileSystem(workingDir);
        const name = await chooseJobName(workingFs, input.name);
        const job: Job = {
            version: JOB_VERSION,
            id: crypto.randomUUID(),
            name,
            input: identityOf(input),
            output,
            createdAt: new Date().toISOString(),
            outputStarted: false,
            keepWorkFiles,
            finished: {}
        };
        await writeJob(await workingFs.subdirectory(tempDirName(name)), job);
        return job;
    });

export type RunJobOptions = {
    workingDir: FileSystemDirectoryHandle;
    /** The job's id (Job.id); its job.json must match. */
    id: string;
    /** The job's name (Job.name). */
    name: string;
    /** The source file; only needed while the prepare stage hasn't finished. */
    input?: File;
    /** Asked for the source when prepare has to run without `input`, e.g. after a damaged lod0 was invalidated. */
    getInput?: () => Promise<File | undefined>;
    /** Abort to pause: the running stage's worker is terminated and the stage restarts on resume. */
    signal?: AbortSignal;
    onEvent?: (event: JobEvent) => void;
    createWorker?: () => StageWorker;
};

/** How long a stopping worker gets to release its open files before it is terminated anyway. */
export const STOP_TIMEOUT_MS = 3000;

export const runInWorker = (
    request: StageWorkerRequest,
    {
        signal,
        createWorker,
        onProgress
    }: { signal?: AbortSignal; createWorker: () => StageWorker; onProgress: (event: LogEvent) => void }
): Promise<StageOutcome & { splatTransform: string }> =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new JobPausedError());
            return;
        }
        const worker = createWorker();
        let stopping: (() => void) | null = null;
        const finish = () => {
            signal?.removeEventListener('abort', onAbort);
            worker.onmessage = null;
            worker.onerror = null;
            worker.terminate();
        };
        // pause: ask the worker to release its open files, then terminate it
        const onAbort = () => {
            const timer = setTimeout(() => stopping?.(), STOP_TIMEOUT_MS);
            stopping = () => {
                stopping = null;
                clearTimeout(timer);
                finish();
                reject(new JobPausedError());
            };
            worker.postMessage({ type: 'stop' });
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        worker.onmessage = ({ data }) => {
            if (stopping) {
                // the stage's own outcome no longer matters once a stop is under way
                if (data.type === 'stopped') {
                    stopping();
                }
            } else if (data.type === 'progress') {
                onProgress(data.event);
            } else if (data.type === 'done') {
                finish();
                resolve(data.outcome);
            } else if (data.type === 'error') {
                finish();
                reject(new Error(data.message));
            }
        };
        worker.onerror = (event) => {
            finish();
            reject(new Error(event.message || 'The conversion worker failed to start'));
        };
        worker.postMessage(request);
    });

const stageRequest = (job: Job, stage: Stage, input: File | undefined): StageRequest => {
    switch (stage.kind) {
        case 'prepare':
            if (!input) {
                throw new Error(`The source file ${job.input.name} is needed to continue this conversion`);
            }
            if (!sameInput(identityOf(input), job.input)) {
                throw new Error(`${input.name} isn't the file this conversion started from (${job.input.name})`);
            }
            return { kind: 'prepare', input };
        case 'decimate':
            return { kind: 'decimate', level: stage.level, targetCount: decimateTarget(job, stage.level) };
        case 'write':
            return { kind: 'write', name: job.name, output: job.output, levels: levelCounts(job).length - 1 };
    }
};

/**
 * Run (or resume) a job to completion. Resolves with the finished job after
 * removing its temp folder (unless job.keepWorkFiles); rejects with JobPausedError when paused, or with
 * the stage's error (the job then resumes from that stage).
 */
export const runJob = ({
    workingDir,
    id,
    name,
    input,
    getInput,
    signal,
    onEvent,
    createWorker = createStageWorker
}: RunJobOptions) =>
    withJobLock(id, name, async (): Promise<Job> => {
        const workingFs = new DirectoryFileSystem(workingDir);
        if (!(await workingFs.exists(tempDirName(name)))) {
            throw new Error(`No conversion named '${name}' in this folder`);
        }
        const tempFs = await workingFs.subdirectory(tempDirName(name));
        let job = await readJob(tempFs);
        if (!job || job.id !== id) {
            throw new Error(`No conversion named '${name}' in this folder`);
        }

        // a killed stage leaves swap files and possibly an empty level file;
        // once the streamed SOG is written the levels aren't needed (cleanup
        // may have stopped part-way through removing them)
        await removeSwapFiles(tempFs);
        const invalid = job.finished.write ? null : await firstInvalidLevel(job, tempFs);
        if (invalid !== null) {
            job = invalidateFromLevel(job, invalid);
            await writeJob(tempFs, job);
            onEvent?.({ type: 'job-updated', job });
        }

        let source = input;
        for (let stage = nextStage(job); stage; stage = nextStage(job)) {
            if (signal?.aborted) {
                throw new JobPausedError();
            }
            if (stage.kind === 'prepare' && !source) {
                source = await getInput?.();
            }
            const request = stageRequest(job, stage, source);

            if (stage.kind === 'write') {
                const path = outputPath(job);
                if (await workingFs.exists(path)) {
                    if (!job.outputStarted) {
                        throw new Error(`'${path}' already exists in the working folder`);
                    }
                    // our own partial output from an interrupted write
                    await workingFs.remove(path);
                }
                if (!job.outputStarted) {
                    job = { ...job, outputStarted: true };
                    await writeJob(tempFs, job);
                }
            }

            const stages = plannedStages(job);
            const index = stages.findIndex((s) => stageKey(s) === stageKey(stage));
            onEvent?.({ type: 'stage-start', stage, index, total: stages.length });

            const started = performance.now();
            const current = stage;
            const outcome = await runInWorker(
                { type: 'run', workingDir, tempDirName: tempDirName(name), stage: request },
                {
                    signal,
                    createWorker,
                    onProgress: (event) => onEvent?.({ type: 'stage-progress', stage: current, event })
                }
            );
            const result: StageResult = { ...outcome, durationMs: Math.round(performance.now() - started) };
            job = { ...job, finished: { ...job.finished, [stageKey(stage)]: result } };
            await writeJob(tempFs, job);
            onEvent?.({ type: 'stage-done', stage, result, job });
        }

        if (!job.keepWorkFiles) {
            await workingFs.remove(tempDirName(name));
        }
        onEvent?.({ type: 'job-done', job });
        return job;
    });

/**
 * Cancel a job: delete its temp folder and any partial output it created (a
 * finished streamed SOG is the user's result, so it stays). Pause it first
 * (abort runJob's signal) if it is running in this tab.
 */
export const cancelJob = ({
    workingDir,
    id,
    name
}: {
    workingDir: FileSystemDirectoryHandle;
    id: string;
    name: string;
}) =>
    withJobLock(id, name, async (): Promise<void> => {
        const workingFs = new DirectoryFileSystem(workingDir);
        if (!(await workingFs.exists(tempDirName(name)))) {
            return;
        }
        const job = await readJob(await workingFs.subdirectory(tempDirName(name)));
        if (!job || job.id !== id) {
            // not this job: leave it alone
            return;
        }
        if (job.outputStarted && !job.finished.write) {
            await workingFs.remove(outputPath(job));
        }
        await workingFs.remove(tempDirName(name));
    });
