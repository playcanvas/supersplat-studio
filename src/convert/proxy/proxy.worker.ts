/**
 * Dedicated worker making one proxy (started by run-proxy.ts with
 * `new Worker(new URL(...), { type: 'module' })`), reading the source file in slices.
 */

import { makeProxy } from './proxy';

type ProxyRequest = { file: File; target: number };
type ProxyMessage =
    | { type: 'progress'; done: number }
    | { type: 'done'; ply: Uint8Array; count: number; sourceCount: number }
    | { type: 'error'; message: string };

// The project's TypeScript lib is DOM, not WebWorker
const scope = self as unknown as {
    postMessage(message: ProxyMessage, transfer?: Transferable[]): void;
    onmessage: ((event: MessageEvent<ProxyRequest>) => void) | null;
};

scope.onmessage = async (event) => {
    const { file, target } = event.data;
    try {
        const read = async (offset: number, length: number) =>
            new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
        const result = await makeProxy(read, file.size, {
            target,
            onProgress: (done) => scope.postMessage({ type: 'progress', done })
        });
        scope.postMessage({ type: 'done', ...result }, [result.ply.buffer]);
    } catch (err) {
        scope.postMessage({ type: 'error', message: (err as Error).message });
    }
};

export type { ProxyMessage, ProxyRequest };
