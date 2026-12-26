// The conversions the Convert screen runs, one after another, each into a folder: SOG in a single
// stage, streamed SOG through superspl.at's job runner, which saves each finished stage so a
// paused or interrupted job resumes where it stopped, and a project's generated collision, which
// Build queues after its splats. A streamed job is remembered in IndexedDB for the start screen to
// offer again. The screen subscribes; every change makes a new state.

import webpWasmUrl from '@playcanvas/splat-transform/lib/webp.wasm?url';

import { voxelFiles } from '../scene/collision-files';

import { BrowserFileSystem } from './browser-file-system';
import type { Generation } from './collision/generate';
import { runGenerate } from './collision/run-collision';
import { DirectoryFileSystem } from './directory-file-system';
import { indexedDbJobPersistence } from './streamed-sog/job-persistence';
import type { InputInfo, SavedJob } from './streamed-sog/job-persistence';
import { cancelJob, createJob, createStageWorker, heldJobIds, runInWorker, runJob } from './streamed-sog/job-runner';
import { isStreamedSogInput, lodLevelCount } from './streamed-sog/plan';
import type { Job, Stage } from './streamed-sog/plan';
import { applyLogEvent, buildRunView, initialStageProgress } from './streamed-sog/progress-model';
import type { StageProgress } from './streamed-sog/progress-model';

type ConvertKind = 'sog' | 'streamed' | 'collision';

/** A collision to generate: what from, and its .voxel.json's path in the item's folder (the project's). */
type CollisionJob = { generation: Generation; filename: string };

type ItemStatus = 'waiting' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';

type ConvertItem = {
    id: string;
    file: File;
    /** The file's handle, when it came from the picker or a drop: what lets a job resume after a reload. */
    handle: FileSystemFileHandle | null;
    /** From the file's header: gaussians, SH bands and size. Null while it is read. */
    info: InputInfo | null;
    kind: ConvertKind;
    status: ItemStatus;
    /** The folder it converts into, set when it starts. */
    folder: FileSystemDirectoryHandle | null;
    /** 0..1, or null when the stage reports no progress. */
    fraction: number | null;
    /** When it should finish (performance.now() time), once there is enough to go on. */
    finishAt: number | null;
    /** What it is doing, in words. */
    activity: string;
    startedAt: number | null;
    /** What it wrote: the path in its folder (a .sog file, or a streamed SOG's lod-meta.json). */
    result: { name: string; path: string; bytes: number; ms: number } | null;
    error: string | null;
    /** A streamed SOG's job record. */
    job: Job | null;
    /** A collision's generation. */
    collision: CollisionJob | null;
};

type QueueState = {
    items: ConvertItem[];
    /** The folder new conversions go into. */
    folder: FileSystemDirectoryHandle | null;
    /** Whether one is running. */
    running: boolean;
};

// Above this many gaussians a streamed SOG is the default: it loads progressively, where one SOG
// would have to arrive whole
const STREAMED_ABOVE = 1_000_000;

const ACCEPTED = 'PLY, SOG, SPZ, SPLAT or KSPLAT';

/** What a file can become: a SOG is one already, so it can only become a streamed SOG. */
const kindsFor = (name: string): ConvertKind[] =>
    name.toLowerCase().endsWith('.sog') ? ['streamed'] : ['sog', 'streamed'];

/** What a file becomes by default, from its header: a large one, a streamed SOG. */
const defaultKind = (name: string, info: InputInfo): ConvertKind => {
    const kinds = kindsFor(name);
    if (kinds.length === 1) return kinds[0];
    return info.count > STREAMED_ABOVE ? 'streamed' : 'sog';
};

let codecReady: Promise<void> | null = null;

// A file's header: gaussians and SH bands, without decoding the body
const readInfo = async (file: File): Promise<InputInfo> => {
    const st = await import('@playcanvas/splat-transform');
    // a SOG's header is in its images
    codecReady ??= Promise.resolve().then(() => {
        st.WebPCodec.wasmUrl = webpWasmUrl;
    });
    await codecReady;
    const info = await st.readFileInfo({
        filename: file.name,
        inputFormat: st.getInputFormat(file.name),
        fileSystem: new BrowserFileSystem(file)
    });
    return { format: info.format, count: info.numGaussians, shBands: info.shBands, size: file.size };
};

// A name for a SOG output nothing in the folder has: lobby.sog, then lobby-2.sog and so on
const freeSogName = async (fs: DirectoryFileSystem, stem: string) => {
    for (let n = 1; ; n++) {
        const name = n === 1 ? stem : `${stem}-${n}`;
        const taken = await Promise.all([`${name}.sog`, `supersplat-temp-${name}`].map((p) => fs.exists(p)));
        if (!taken.some(Boolean)) return name;
    }
};

const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');

// The running stage of a streamed SOG, in words
const describe = (stage: Stage, job: Job, count: number) => {
    if (stage.kind === 'prepare') return 'Preparing the source';
    if (stage.kind === 'write') return 'Writing the streamed SOG';
    const levels = lodLevelCount(job.finished.prepare?.count ?? count);
    return `Building detail level ${stage.level} of ${levels}`;
};

// Keeps the machine awake, and asks before the page is left, while a conversion runs
const guardRun = async () => {
    let lock: WakeLockSentinel | null = null;
    const acquire = async () => {
        lock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
    };
    const onVisible = () => {
        if (document.visibilityState === 'visible') void acquire();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    await acquire();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('beforeunload', onBeforeUnload);
        void (lock as WakeLockSentinel | null)?.release();
    };
};

class ConvertQueue {
    private state: QueueState = { items: [], folder: null, running: false };

    private listeners = new Set<() => void>();

    // aborts the running conversion: pause, or the first half of cancel
    private abort: AbortController | null = null;

    // what the running one should become once it stops
    private stopAs: 'paused' | 'cancelled' | null = null;

    private ticker: ReturnType<typeof setInterval> | null = null;

    subscribe = (listener: () => void) => {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    };

    getState = () => this.state;

    private set(next: Partial<QueueState>) {
        this.state = { ...this.state, ...next };
        this.listeners.forEach((l) => l());
    }

    private update(id: string, change: Partial<ConvertItem>) {
        this.set({ items: this.state.items.map((item) => (item.id === id ? { ...item, ...change } : item)) });
    }

    private item(id: string) {
        return this.state.items.find((item) => item.id === id);
    }

    /**
     * Files to convert. Each defaults to SOG or, when large, streamed SOG once its header is read,
     * unless it says; a project's files say, and go into its folder.
     *
     * @param files - The files, with their handles where known.
     * @returns The ids of the items added, and the names of files that can't be converted.
     */
    add(
        files: {
            file: File;
            handle: FileSystemFileHandle | null;
            kind?: ConvertKind;
            folder?: FileSystemDirectoryHandle;
        }[]
    ) {
        const skipped: string[] = [];
        const added: ConvertItem[] = [];
        const chosen = new Set<string>();
        for (const { file, handle, kind, folder } of files) {
            if (!isStreamedSogInput(file.name)) {
                skipped.push(file.name);
                continue;
            }
            const id = crypto.randomUUID();
            if (kind) chosen.add(id);
            added.push({
                id,
                file,
                handle,
                info: null,
                kind: kind ?? kindsFor(file.name)[0],
                status: 'waiting',
                folder: folder ?? null,
                fraction: null,
                finishAt: null,
                activity: 'Waiting',
                startedAt: null,
                result: null,
                error: null,
                job: null,
                collision: null
            });
        }
        this.set({ items: [...this.state.items, ...added] });
        for (const item of added) {
            readInfo(item.file).then(
                (info) =>
                    this.update(
                        item.id,
                        chosen.has(item.id) ? { info } : { info, kind: defaultKind(item.file.name, info) }
                    ),
                (err: Error) =>
                    this.update(item.id, { status: 'failed', error: `Studio can't read it: ${err.message}` })
            );
        }
        return { ids: added.map((item) => item.id), skipped };
    }

    /**
     * A project's collision to generate, into the project's folder, after what's queued before it.
     *
     * @param job - What it's generated from, and where to.
     * @param folder - The project's folder.
     * @returns The item's id.
     */
    addCollision(job: CollisionJob, folder: FileSystemDirectoryHandle) {
        const id = crypto.randomUUID();
        const info = { format: 'collision', count: 0, shBands: 0, size: 0 };
        const item: ConvertItem = {
            id,
            file: new File([], 'Collision'),
            handle: null,
            info,
            kind: 'collision',
            status: 'waiting',
            folder,
            fraction: null,
            finishAt: null,
            activity: 'Waiting',
            startedAt: null,
            result: null,
            error: null,
            job: null,
            collision: job
        };
        this.set({ items: [...this.state.items, item] });
        return id;
    }

    /** Takes items off the list, as when their project has taken their results. */
    removeAll(ids: string[]) {
        this.set({ items: this.state.items.filter((item) => !ids.includes(item.id) || item.status === 'running') });
    }

    setKind(id: string, kind: ConvertKind) {
        if (this.item(id)?.status === 'waiting') this.update(id, { kind });
    }

    remove(id: string) {
        if (this.item(id)?.status === 'running') return;
        this.set({ items: this.state.items.filter((item) => item.id !== id) });
    }

    setFolder(folder: FileSystemDirectoryHandle) {
        this.set({ folder });
    }

    /** Clears the finished, failed and cancelled ones, for converting more. */
    clearFinished() {
        this.set({ items: this.state.items.filter((item) => !['done', 'failed', 'cancelled'].includes(item.status)) });
    }

    /** Runs the waiting and paused ones, in order, until none is left or one is paused. */
    async start() {
        if (this.state.running) return;
        this.set({ running: true });
        const release = await guardRun();
        this.ticker = setInterval(() => this.tick(), 1000);
        try {
            for (;;) {
                const next = this.state.items.find((item) => item.status === 'waiting' || item.status === 'paused');
                if (!next || (next.status === 'waiting' && !(next.folder ?? this.state.folder))) break;
                if (next.status === 'waiting' && !next.info) {
                    // its header is still being read
                    await this.until(() => {
                        const item = this.item(next.id);
                        return !item || !!item.info || item.status !== 'waiting';
                    });
                    continue;
                }
                const stopped = await this.run(next.id);
                if (stopped === 'paused') break;
            }
        } finally {
            if (this.ticker) clearInterval(this.ticker);
            this.ticker = null;
            release();
            this.set({ running: false });
        }
    }

    /** Pauses the running streamed SOG: it resumes from its last finished stage. */
    pause() {
        this.stopAs = 'paused';
        this.abort?.abort();
    }

    /** Cancels the running one, removing its work files and partial output. */
    cancel(id: string) {
        const item = this.item(id);
        if (item?.status === 'running') {
            this.stopAs = 'cancelled';
            this.abort?.abort();
        } else if (item?.status === 'paused' && item.job && item.folder) {
            const { job, folder } = item;
            void cancelJob({ workingDir: folder, id: job.id, name: job.name }).finally(() =>
                indexedDbJobPersistence.remove(job.id)
            );
            this.update(id, { status: 'cancelled', activity: 'Cancelled' });
        } else if (item?.status === 'waiting') {
            this.remove(id);
        }
    }

    /**
     * A streamed SOG left unfinished, from the start screen, to carry on. Its folder and source
     * need permission again, which the caller asks for on the user's click.
     *
     * @param saved - The job as remembered.
     */
    async resume(saved: SavedJob) {
        // still listed from earlier in this visit: carry that one on
        if (this.state.items.some((item) => item.job?.id === saved.snapshot.id)) return this.start();
        const file = saved.input ? await saved.input.getFile() : null;
        const item: ConvertItem = {
            id: crypto.randomUUID(),
            file: file ?? new File([], saved.snapshot.input.name),
            handle: saved.input ?? null,
            info: saved.inputInfo,
            kind: 'streamed',
            status: 'paused',
            folder: saved.workingDir,
            fraction: null,
            finishAt: null,
            activity: 'Resuming',
            startedAt: null,
            result: null,
            error: null,
            job: saved.snapshot,
            collision: null
        };
        this.set({ items: [...this.state.items, item] });
        return this.start();
    }

    // resolves once the state satisfies a test
    private until(test: () => boolean) {
        return new Promise<void>((resolve) => {
            if (test()) {
                resolve();
                return;
            }
            const off = this.subscribe(() => {
                if (!test()) return;
                off();
                resolve();
            });
        });
    }

    // the time left shown counts down between progress events
    private tick() {
        const running = this.state.items.find((item) => item.status === 'running');
        if (running) this.update(running.id, {});
    }

    private async run(id: string): Promise<'done' | 'paused' | 'cancelled' | 'failed'> {
        const item = this.item(id)!;
        const folder = item.folder ?? this.state.folder!;
        this.abort = new AbortController();
        this.stopAs = null;
        this.update(id, { status: 'running', folder, startedAt: performance.now(), error: null, activity: 'Starting' });
        try {
            if (item.kind === 'sog') await this.runSog(id, folder, this.abort.signal);
            else if (item.kind === 'collision') await this.runCollision(id, folder, this.abort.signal);
            else await this.runStreamed(id, folder, this.abort.signal);
            return 'done';
        } catch (err) {
            const stopped = this.stopAs;
            if (stopped === 'cancelled') {
                await this.cleanUp(id);
                this.update(id, { status: 'cancelled', activity: 'Cancelled', fraction: null, finishAt: null });
                return 'cancelled';
            }
            if (stopped === 'paused' && this.item(id)?.kind === 'streamed') {
                this.update(id, { status: 'paused', activity: 'Paused', finishAt: null });
                await this.remember(id, false);
                return 'paused';
            }
            this.update(id, { status: 'failed', error: (err as Error).message, finishAt: null });
            if (this.item(id)?.kind === 'streamed') await this.remember(id, false);
            return 'failed';
        } finally {
            this.abort = null;
            this.stopAs = null;
        }
    }

    // SOG: one stage in a worker, which can't be paused, only cancelled
    private async runSog(id: string, folder: FileSystemDirectoryHandle, signal: AbortSignal) {
        const item = this.item(id)!;
        const fs = new DirectoryFileSystem(folder);
        const name = await freeSogName(fs, stemOf(item.file.name));
        this.update(id, { activity: 'Compressing to SOG', result: { name, path: `${name}.sog`, bytes: 0, ms: 0 } });
        const outcome = await runInWorker(
            {
                type: 'run',
                workingDir: folder,
                tempDirName: `supersplat-temp-${name}`,
                stage: { kind: 'sog', input: item.file, name }
            },
            { signal, createWorker: createStageWorker, onProgress: () => undefined }
        );
        await fs.remove(`supersplat-temp-${name}`);
        const ms = performance.now() - (this.item(id)?.startedAt ?? 0);
        this.update(id, {
            status: 'done',
            activity: 'Done',
            fraction: 1,
            finishAt: null,
            result: { name, path: `${name}.sog`, bytes: outcome.bytes, ms }
        });
    }

    // A collision: generated in a worker, which can't be paused, only cancelled
    private async runCollision(id: string, folder: FileSystemDirectoryHandle, signal: AbortSignal) {
        const { generation, filename } = this.item(id)!.collision!;
        this.update(id, { activity: 'Starting' });
        await runGenerate(folder, generation, filename, {
            signal,
            onProgress: ({ step, fraction }) => this.update(id, { activity: step, fraction })
        });
        const fs = new DirectoryFileSystem(folder);
        // the lighting's .light.bin is left out when nothing inside the grid lights it
        const [json, bin, light] = voxelFiles(filename);
        const written = (await fs.exists(light)) ? [json, bin, light] : [json, bin];
        const sizes = await Promise.all(written.map(async (path) => (await fs.getFile(path)).size));
        const ms = performance.now() - (this.item(id)?.startedAt ?? 0);
        this.update(id, {
            status: 'done',
            activity: 'Done',
            fraction: 1,
            finishAt: null,
            result: { name: 'collision', path: filename, bytes: sizes.reduce((a, b) => a + b, 0), ms }
        });
    }

    // Streamed SOG: the job runner, stage by stage, remembering the job after each
    private async runStreamed(id: string, folder: FileSystemDirectoryHandle, signal: AbortSignal) {
        const item = this.item(id)!;
        const count = item.info?.count ?? 0;
        let job = item.job ?? (await createJob({ workingDir: folder, input: item.file, output: 'folder' }));
        this.update(id, { job });
        await this.remember(id, true);
        let active: { stage: Stage; progress: StageProgress; startedAt: number } | null = null;
        const show = () => {
            const view = buildRunView({
                job,
                estimatedCount: count,
                active: active
                    ? {
                          stage: active.stage,
                          progress: active.progress,
                          elapsedMs: performance.now() - active.startedAt
                      }
                    : null,
                running: true
            });
            this.update(id, {
                job,
                fraction: view.fraction,
                finishAt: view.etaMs === null ? null : performance.now() + view.etaMs,
                activity: active ? describe(active.stage, job, count) : 'Starting'
            });
        };
        await runJob({
            workingDir: folder,
            id: job.id,
            name: job.name,
            input: item.file.size ? item.file : undefined,
            signal,
            onEvent: (event) => {
                if (event.type === 'stage-start') {
                    active = { stage: event.stage, progress: initialStageProgress(), startedAt: performance.now() };
                } else if (event.type === 'stage-progress' && active) {
                    active.progress = applyLogEvent(active.stage, active.progress, event.event);
                } else if (event.type === 'stage-done' || event.type === 'job-updated' || event.type === 'job-done') {
                    job = event.job;
                    if (event.type === 'stage-done') void this.remember(id, true, job);
                }
                show();
            }
        });
        await indexedDbJobPersistence.remove(job.id);
        const ms = Object.values(job.finished).reduce((sum, stage) => sum + stage.durationMs, 0);
        this.update(id, {
            status: 'done',
            activity: 'Done',
            fraction: 1,
            finishAt: null,
            job,
            result: { name: job.name, path: `${job.name}/lod-meta.json`, bytes: job.finished.write?.bytes ?? 0, ms }
        });
    }

    // a streamed SOG as the start screen will offer it after a reload
    private async remember(id: string, running: boolean, job = this.item(id)?.job ?? null) {
        const item = this.item(id);
        if (!item?.folder || !job || !item.info) return;
        await indexedDbJobPersistence
            .save({
                name: job.name,
                workingDir: item.folder,
                input: item.handle ?? undefined,
                inputInfo: item.info,
                snapshot: job,
                running
            })
            .catch(() => undefined);
    }

    // after a cancel: a SOG's work folder and partial file, or a streamed SOG's job
    private async cleanUp(id: string) {
        const item = this.item(id);
        if (!item?.folder) return;
        if (item.kind === 'sog' && item.result) {
            const fs = new DirectoryFileSystem(item.folder);
            await fs.remove(`supersplat-temp-${item.result.name}`).catch(() => undefined);
            await fs.remove(item.result.path).catch(() => undefined);
        } else if (item.job) {
            await cancelJob({ workingDir: item.folder, id: item.job.id, name: item.job.name }).catch(() => undefined);
            await indexedDbJobPersistence.remove(item.job.id);
        }
    }
}

/**
 * Streamed SOGs left unfinished (paused, failed, or their tab closed), that no tab is running.
 *
 * @returns The jobs as remembered.
 */
const unfinishedConversions = async (): Promise<SavedJob[]> => {
    const [saved, held] = await Promise.all([indexedDbJobPersistence.list().catch(() => []), heldJobIds()]);
    return saved.filter((job) => !held.has(job.snapshot.id));
};

/**
 * Forgets an unfinished conversion, removing its work files if its folder can still be reached.
 *
 * @param saved - The job as remembered.
 */
const discardConversion = async (saved: SavedJob) => {
    await cancelJob({ workingDir: saved.workingDir, id: saved.snapshot.id, name: saved.name }).catch(() => undefined);
    await indexedDbJobPersistence.remove(saved.snapshot.id);
};

const queue = new ConvertQueue();

export type { CollisionJob, ConvertItem, ConvertKind, QueueState };
export { ACCEPTED, discardConversion, kindsFor, queue, unfinishedConversions };
