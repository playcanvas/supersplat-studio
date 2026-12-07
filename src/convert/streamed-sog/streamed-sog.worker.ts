/**
 * Dedicated worker running one streamed-SOG stage (started by job-runner.ts
 * with `new Worker(new URL(...), { type: 'module' })`). One worker per stage:
 * terminating it releases the stage's memory and its GPU device.
 */

import { WebPCodec, WorkerQueue } from '@playcanvas/splat-transform';
import webpWasmUrl from '@playcanvas/splat-transform/lib/webp.wasm?url';
import splatTransformWorkerUrl from '@playcanvas/splat-transform/worker?url';

import { hostStage, stopStage } from './stage-host';
import type { StageWorkerMessage, StageWorkerRequest, StageWorkerStop } from './worker-protocol';

// Under Vite neither asset resolves on its own: the WASM is fetched by URL, and
// without workerUrl splat-transform's pool silently runs its tasks inline.
WebPCodec.wasmUrl = webpWasmUrl;
WorkerQueue.workerUrl = splatTransformWorkerUrl;

// The project's TypeScript lib is DOM, not WebWorker
const scope = self as unknown as {
    postMessage(message: StageWorkerMessage): void;
    onmessage: ((event: MessageEvent<StageWorkerRequest | StageWorkerStop>) => void) | null;
};

const post = (message: StageWorkerMessage) => scope.postMessage(message);

scope.onmessage = (event) => {
    if (event.data.type === 'stop') {
        void stopStage(post);
    } else {
        void hostStage(event.data, post);
    }
};
