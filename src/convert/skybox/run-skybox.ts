import type { SkyboxMessage, SkyboxRequest } from './skybox.worker';

/**
 * Converts a Radiance .hdr equirect image to an image skybox's file: a lossless WebP of RGBP
 * pixels, as superspl.at's skybox upload makes one, in a worker of its own.
 *
 * @param file - The .hdr file.
 * @returns The .webp, named for the .hdr.
 */
const convertHdr = (file: File) =>
    new Promise<File>((resolve, reject) => {
        const worker = new Worker(new URL('./skybox.worker.ts', import.meta.url), { type: 'module' });
        const what = `convert ${file.name} to a skybox`;
        worker.onmessage = ({ data }: MessageEvent<SkyboxMessage>) => {
            worker.terminate();
            if (data.type === 'done') {
                const webp = new Uint8Array(data.webp.length);
                webp.set(data.webp);
                resolve(new File([webp], file.name.replace(/\.hdr$/i, '.webp'), { type: 'image/webp' }));
            } else {
                reject(new Error(`Studio can't ${what}: ${data.message}`));
            }
        };
        worker.onerror = (event) => {
            worker.terminate();
            reject(new Error(`Studio can't ${what}: ${event.message}`));
        };
        worker.postMessage({ file } satisfies SkyboxRequest);
    });

export { convertHdr };
