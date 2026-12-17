import type { CollisionMessage, CollisionRequest } from './collision.worker';
import type { FitBox, FitSplat } from './fit';
import type { Generation } from './generate';

// A request to the collision worker, in a worker of its own so the page stays responsive: what it
// sends back when done, or its error, said as what Studio couldn't do
const run = (request: CollisionRequest, what: string) =>
    new Promise<CollisionMessage & { type: 'done' }>((resolve, reject) => {
        const worker = new Worker(new URL('./collision.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<CollisionMessage>) => {
            worker.terminate();
            const message = event.data;
            if (message.type === 'done') resolve(message);
            else reject(new Error(`Studio can't ${what}: ${message.message}`));
        };
        worker.onerror = (event) => {
            worker.terminate();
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
 */
const runGenerate = async (root: FileSystemDirectoryHandle, generation: Generation, filename: string) => {
    await run({ type: 'generate', root, generation, filename }, 'generate the collision');
};

export { runFit, runGenerate };
