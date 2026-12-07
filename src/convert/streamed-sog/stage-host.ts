/**
 * Runs one stage inside the worker and reports back over postMessage:
 * splat-transform's log events become 'progress' messages (bar ticks
 * throttled), then a single 'done' or 'error'.
 */

import { logger, version } from '@playcanvas/splat-transform';
import type { DeviceCreator, LogEvent } from '@playcanvas/splat-transform';

import { DirectoryFileSystem, abortOpenWriters } from '../directory-file-system';

import { createWorkerGpuDevice } from './gpu-device';
import { runStage } from './stages';
import type { StageWorkerMessage, StageWorkerRequest } from './worker-protocol';

const BAR_TICK_INTERVAL_MS = 250;

const forwardLogEvents = (post: (message: StageWorkerMessage) => void) => {
    const lastTick = new Map<string, number>();
    logger.setRenderer({
        handle: (event: LogEvent) => {
            if (event.kind === 'barTick') {
                const now = performance.now();
                if (now - (lastTick.get(event.name) ?? -Infinity) < BAR_TICK_INTERVAL_MS) {
                    return;
                }
                lastTick.set(event.name, now);
            }
            post({ type: 'progress', event });
        }
    });
};

export const hostStage = async (
    request: StageWorkerRequest,
    post: (message: StageWorkerMessage) => void,
    createGpuDevice: DeviceCreator = createWorkerGpuDevice
): Promise<void> => {
    forwardLogEvents(post);
    try {
        const workingFs = new DirectoryFileSystem(request.workingDir);
        const tempFs = await workingFs.subdirectory(request.tempDirName);
        let device: ReturnType<DeviceCreator> | undefined;
        const outcome = await runStage(request.stage, {
            tempFs,
            workingFs,
            createDevice: () => (device ??= createGpuDevice())
        });
        post({ type: 'done', outcome: { ...outcome, splatTransform: version } });
    } catch (error) {
        post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
};

/**
 * Before the page terminates this worker: abort every open writer, so the
 * files the stage was writing are unlocked straight away (a terminated
 * worker's streams otherwise hold their locks for a while), then say so.
 */
export const stopStage = async (post: (message: StageWorkerMessage) => void): Promise<void> => {
    await abortOpenWriters();
    post({ type: 'stopped' });
};
