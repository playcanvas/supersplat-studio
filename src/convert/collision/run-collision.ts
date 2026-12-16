import type { CollisionMessage, CollisionRequest } from './collision.worker';
import type { FitBox, FitSplat } from './fit';

/**
 * Fits a generated collision's starting include volume in a worker of its own, so the page stays
 * responsive: a box around the splats' gaussians that survive the cluster filter from the seed.
 *
 * @param root - The project folder.
 * @param splats - The splats' files, relative to it, and their transforms in the collision node's space.
 * @param seed - The seed, in the collision node's space.
 * @returns The box, or null when no gaussian is left.
 */
const runFit = (root: FileSystemDirectoryHandle, splats: FitSplat[], seed: number[]) =>
    new Promise<FitBox | null>((resolve, reject) => {
        const worker = new Worker(new URL('./collision.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<CollisionMessage>) => {
            worker.terminate();
            const message = event.data;
            if (message.type === 'done') resolve(message.box);
            else reject(new Error(`Studio can't fit the collision's volume: ${message.message}`));
        };
        worker.onerror = (event) => {
            worker.terminate();
            reject(new Error(`Studio can't fit the collision's volume: ${event.message}`));
        };
        worker.postMessage({ type: 'fit', root, splats, seed } satisfies CollisionRequest);
    });

export { runFit };
