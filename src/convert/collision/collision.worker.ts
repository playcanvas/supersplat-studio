/**
 * Dedicated worker for a generated collision's work on the GPU (started by run-collision.ts with
 * `new Worker(new URL(...), { type: 'module' })`): fitting its starting include volume.
 */

import { DirectoryFileSystem } from '../directory-file-system';
import { createWorkerGpuDevice } from '../streamed-sog/gpu-device';

import { fitBox } from './fit';
import type { FitBox, FitSplat } from './fit';

type CollisionRequest = { type: 'fit'; root: FileSystemDirectoryHandle; splats: FitSplat[]; seed: number[] };
type CollisionMessage = { type: 'done'; box: FitBox | null } | { type: 'error'; message: string };

// The project's TypeScript lib is DOM, not WebWorker
const scope = self as unknown as {
    postMessage(message: CollisionMessage): void;
    onmessage: ((event: MessageEvent<CollisionRequest>) => void) | null;
};

scope.onmessage = async (event) => {
    const { root, splats, seed } = event.data;
    try {
        const box = await fitBox(new DirectoryFileSystem(root), splats, seed, createWorkerGpuDevice);
        scope.postMessage({ type: 'done', box });
    } catch (err) {
        scope.postMessage({ type: 'error', message: (err as Error).message });
    }
};

export type { CollisionMessage, CollisionRequest };
