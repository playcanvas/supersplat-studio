/**
 * Dedicated worker for a generated collision's work on the GPU (started by run-collision.ts with
 * `new Worker(new URL(...), { type: 'module' })`): fitting its starting include volume, and
 * generating its voxels, saying how far it has got.
 */

import { logger, WebPCodec } from '@playcanvas/splat-transform';
import type { LogEvent } from '@playcanvas/splat-transform';
import webpWasmUrl from '@playcanvas/splat-transform/lib/webp.wasm?url';

import { DirectoryFileSystem } from '../directory-file-system';
import { createWorkerGpuDevice } from '../streamed-sog/gpu-device';

import { fitBox } from './fit';
import type { FitBox, FitSplat } from './fit';
import { generateVoxels } from './generate';
import type { Generation } from './generate';

type CollisionRequest =
    | { type: 'fit'; root: FileSystemDirectoryHandle; splats: FitSplat[]; seed: number[] }
    | { type: 'generate'; root: FileSystemDirectoryHandle; generation: Generation; filename: string };
type CollisionMessage =
    | { type: 'progress'; step?: string; fraction: number | null }
    | { type: 'done'; box?: FitBox | null }
    | { type: 'error'; message: string };

// The project's TypeScript lib is DOM, not WebWorker
const scope = self as unknown as {
    postMessage(message: CollisionMessage): void;
    onmessage: ((event: MessageEvent<CollisionRequest>) => void) | null;
};

// reading a SOG decodes its images with this
WebPCodec.wasmUrl = webpWasmUrl;

// splat-transform's steps, as progress: each named step, and its bar's share done
logger.setRenderer({
    handle: (event: LogEvent) => {
        if (event.kind === 'scopeStart' || event.kind === 'barStart') {
            scope.postMessage({ type: 'progress', step: event.name, fraction: null });
        } else if (event.kind === 'barTick' && event.total) {
            scope.postMessage({ type: 'progress', fraction: event.current / event.total });
        }
    }
});

scope.onmessage = async (event) => {
    const request = event.data;
    // one device for every step that needs one
    let device: ReturnType<typeof createWorkerGpuDevice> | undefined;
    const createDevice = () => (device ??= createWorkerGpuDevice());
    try {
        const fileSystem = new DirectoryFileSystem(request.root);
        if (request.type === 'fit') {
            scope.postMessage({
                type: 'done',
                box: await fitBox(fileSystem, request.splats, request.seed, createDevice)
            });
        } else {
            await generateVoxels(fileSystem, request.generation, request.filename, createDevice, (step) =>
                scope.postMessage({ type: 'progress', step, fraction: null })
            );
            scope.postMessage({ type: 'done' });
        }
    } catch (err) {
        scope.postMessage({ type: 'error', message: (err as Error).message });
    }
};

export type { CollisionMessage, CollisionRequest };
