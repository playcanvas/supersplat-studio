import type { CollisionMessage, CollisionRequest } from './collision.worker';
import type { FitBox, FitSplat } from './fit';
import type { Generation } from './generate';

/** How far a generation has got: the step it's on, in words, and that step's share done (null when it doesn't say). */
type CollisionProgress = { step: string; fraction: number | null };

// A request to the collision worker, in a worker of its own so the page stays responsive: what it
// sends back when done, or its error, said as what Studio couldn't do. Aborting ends the worker
const run = (
    request: CollisionRequest,
    what: string,
    options: { signal?: AbortSignal; onProgress?: (progress: CollisionProgress) => void } = {}
) =>
    new Promise<CollisionMessage & { type: 'done' }>((resolve, reject) => {
        const worker = new Worker(new URL('./collision.worker.ts', import.meta.url), { type: 'module' });
        let step = '';
        const stop = () => {
            worker.terminate();
            reject(new DOMException(`Studio stopped: ${what}`, 'AbortError'));
        };
        options.signal?.addEventListener('abort', stop, { once: true });
        const end = () => {
            worker.terminate();
            options.signal?.removeEventListener('abort', stop);
        };
        worker.onmessage = (event: MessageEvent<CollisionMessage>) => {
            const message = event.data;
            if (message.type === 'progress') {
                step = message.step ?? step;
                options.onProgress?.({ step, fraction: message.fraction });
                return;
            }
            end();
            if (message.type === 'done') resolve(message);
            else reject(new Error(`Studio can't ${what}: ${message.message}`));
        };
        worker.onerror = (event) => {
            end();
            reject(new Error(`Studio can't ${what}: ${event.message}`));
        };
        worker.postMessage(request);
    });

/**
 * Fits a generated collision's starting include volume: a box around the splats' gaussians that
 * survive the cluster filter from the seed.
 *
 * @param root - The project folder.
 * @param splats - The splats' files, relative to it, and their transforms in the collision node's space.
 * @param seed - The seed, in the collision node's space.
 * @returns The box, or null when no gaussian is left.
 */
const runFit = async (root: FileSystemDirectoryHandle, splats: FitSplat[], seed: number[]): Promise<FitBox | null> =>
    (await run({ type: 'fit', root, splats, seed }, 'fit the collision’s volume')).box ?? null;

/**
 * Generates a collision's voxel pair into the project folder.
 *
 * @param root - The project folder.
 * @param generation - What it's generated from.
 * @param filename - The .voxel.json's path in the folder.
 * @param options - What stops it, and what hears how far it has got.
 * @param options.signal - Aborted, it stops.
 * @param options.onProgress - Called as it goes.
 */
const runGenerate = async (
    root: FileSystemDirectoryHandle,
    generation: Generation,
    filename: string,
    options: { signal?: AbortSignal; onProgress?: (progress: CollisionProgress) => void } = {}
) => {
    await run({ type: 'generate', root, generation, filename }, 'generate the collision', options);
};

export type { CollisionProgress };
export { runFit, runGenerate };
