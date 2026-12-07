/**
 * A compute-only PlayCanvas WebGPU device inside a dedicated worker.
 *
 * Workers have navigator.gpu but no window or document. PlayCanvas reads
 * `window.navigator.gpu` and expects a canvas, so — as splat-transform's CLI
 * does under Node — give it a minimal window and a canvas whose getContext()
 * returns null (PlayCanvas skips presentation setup without a context).
 */

import type { GraphicsDevice } from 'playcanvas';

const WORKER_CANVAS = {
    width: 1024,
    height: 512,
    getContext: (): null => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 512, right: 1024, bottom: 512 }),
    addEventListener: () => undefined,
    removeEventListener: () => undefined
};

export const createWorkerGpuDevice = async (): Promise<GraphicsDevice> => {
    // Studio's TypeScript lib has no WebGPU types
    if (!(navigator as Navigator & { gpu?: unknown }).gpu) {
        throw new Error('WebGPU is not available in this browser');
    }

    const scope = globalThis as { window?: { navigator: Navigator } };
    scope.window ??= { navigator };

    const { WebgpuGraphicsDevice } = await import('playcanvas');
    const device = new WebgpuGraphicsDevice(WORKER_CANVAS as unknown as HTMLCanvasElement, {
        antialias: false,
        depth: false,
        stencil: false
    });
    await device.createDevice();
    return device;
};
