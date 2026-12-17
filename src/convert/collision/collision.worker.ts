/**
 * Dedicated worker for a generated collision's work on the GPU (started by run-collision.ts with
 * `new Worker(new URL(...), { type: 'module' })`): fitting its starting include volume, and
 * generating its voxels.
 */

import { DirectoryFileSystem } from '../directory-file-system';
import { createWorkerGpuDevice } from '../streamed-sog/gpu-device';

import { fitBox } from './fit';
import type { FitBox, FitSplat } from './fit';
import { generateVoxels } from './generate';
import type { Generation } from './generate';

type CollisionRequest =
    | { type: 'fit'; root: FileSystemDirectoryHandle; splats: FitSplat[]; seed: number[] }
    | { type: 'generate'; root: FileSystemDirectoryHandle; generation: Generation; filename: string };
type CollisionMessage = { type: 'done'; box?: FitBox | null } | { type: 'error'; message: string };

// The project's TypeScript lib is DOM, not WebWorker
const scope = self as unknown as {
    postMessage(message: CollisionMessage): void;
    onmessage: ((event: MessageEvent<CollisionRequest>) => void) | null;
};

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
            await generateVoxels(fileSystem, request.generation, request.filename, createDevice);
            scope.postMessage({ type: 'done' });
        }
    } catch (err) {
        scope.postMessage({ type: 'error', message: (err as Error).message });
    }
};

export type { CollisionMessage, CollisionRequest };
