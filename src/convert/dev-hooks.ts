// Development only: run conversions from the browser checks directly, without the Convert page.
// Each resolves with how long it took and what it wrote.

import { DirectoryFileSystem } from './directory-file-system';
import { createJob, createStageWorker, runInWorker, runJob } from './streamed-sog/job-runner';
import { stageKey } from './streamed-sog/plan';

type StageTiming = { stage: string; ms: number; count?: number; bytes: number };

const sog = async (input: File, folder: FileSystemDirectoryHandle, name: string) => {
    const tempDirName = `supersplat-temp-${name}`;
    const started = performance.now();
    let events = 0;
    const outcome = await runInWorker(
        { type: 'run', workingDir: folder, tempDirName, stage: { kind: 'sog', input, name } },
        { createWorker: createStageWorker, onProgress: () => events++ }
    );
    await new DirectoryFileSystem(folder).remove(tempDirName);
    return { ms: Math.round(performance.now() - started), outcome, events };
};

const streamed = async (input: File, folder: FileSystemDirectoryHandle, pauseAfterMs?: number) => {
    const job = await createJob({ workingDir: folder, input, output: 'folder' });
    const stages: StageTiming[] = [];
    const onEvent = (event: Parameters<NonNullable<Parameters<typeof runJob>[0]['onEvent']>>[0]) => {
        if (event.type === 'stage-done') {
            stages.push({
                stage: stageKey(event.stage),
                ms: event.result.durationMs,
                count: event.result.count,
                bytes: event.result.bytes
            });
        }
    };
    const started = performance.now();
    let paused = false;
    if (pauseAfterMs !== undefined) {
        // pause part-way, then resume from the stage that was running
        const controller = new AbortController();
        setTimeout(() => controller.abort(), pauseAfterMs);
        try {
            await runJob({ workingDir: folder, id: job.id, name: job.name, input, signal: controller.signal, onEvent });
        } catch (err) {
            if ((err as Error).name !== 'JobPausedError') throw err;
            paused = true;
        }
    }
    await runJob({ workingDir: folder, id: job.id, name: job.name, input, onEvent });
    return { ms: Math.round(performance.now() - started), name: job.name, stages, paused };
};

const register = () => {
    (window as unknown as Record<string, unknown>).studioConvert = { sog, streamed };
};

export { register };
