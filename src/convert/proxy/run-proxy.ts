import { parseHeader } from './proxy';
import type { ProxyResult } from './proxy';
import type { ProxyMessage, ProxyRequest } from './proxy.worker';

/**
 * Makes a proxy of a PLY in a worker of its own, so the page stays responsive.
 *
 * @param file - The source PLY.
 * @param target - Gaussians wanted in the proxy.
 * @param onProgress - Called with 0..1 as it goes.
 * @returns The proxy as a PLY, with its count and the source's.
 */
const runProxy = (file: File, target: number, onProgress?: (done: number) => void) =>
    new Promise<ProxyResult>((resolve, reject) => {
        const worker = new Worker(new URL('./proxy.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<ProxyMessage>) => {
            const message = event.data;
            if (message.type === 'progress') {
                onProgress?.(message.done);
                return;
            }
            worker.terminate();
            if (message.type === 'done') resolve(message);
            else reject(new Error(`Studio can't make a proxy of ${file.name}: ${message.message}`));
        };
        worker.onerror = (event) => {
            worker.terminate();
            reject(new Error(`Studio can't make a proxy of ${file.name}: ${event.message}`));
        };
        worker.postMessage({ file, target } satisfies ProxyRequest);
    });

/**
 * The gaussians in a PLY, from its header, without reading the rest.
 *
 * @param file - The PLY.
 * @returns Its gaussians.
 */
const plyCount = async (file: File) =>
    (
        await parseHeader(
            async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
            file.size
        )
    ).count;

export { plyCount, runProxy };
