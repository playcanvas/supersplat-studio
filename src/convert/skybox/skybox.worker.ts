/**
 * Dedicated worker that turns a Radiance .hdr equirect image into an image skybox's lossless WebP
 * of RGBP pixels (started by run-skybox.ts with `new Worker(new URL(...), { type: 'module' })`),
 * so a large image doesn't hold up the page.
 */

import { WebPCodec } from '@playcanvas/splat-transform';
import webpWasmUrl from '@playcanvas/splat-transform/lib/webp.wasm?url';

import { readHdr, rgbeToRgbp } from './hdr';

type SkyboxRequest = { file: File };
type SkyboxMessage = { type: 'done'; webp: Uint8Array } | { type: 'error'; message: string };

// The project's TypeScript lib is DOM, not WebWorker
const scope = self as unknown as {
    postMessage(message: SkyboxMessage, transfer?: Transferable[]): void;
    onmessage: ((event: MessageEvent<SkyboxRequest>) => void) | null;
};

WebPCodec.wasmUrl = webpWasmUrl;

scope.onmessage = async ({ data }) => {
    try {
        const read = readHdr(await data.file.arrayBuffer());
        if (typeof read === 'string') throw new Error(read);
        const codec = await WebPCodec.create();
        const webp = codec.encodeLosslessRGBA(rgbeToRgbp(read.rgba), read.width, read.height) as Uint8Array;
        scope.postMessage({ type: 'done', webp }, [webp.buffer]);
    } catch (err) {
        scope.postMessage({ type: 'error', message: (err as Error).message });
    }
};

export type { SkyboxMessage, SkyboxRequest };
