/**
 * Browser File-backed implementations of the @playcanvas/splat-transform
 * filesystem abstractions.
 *
 * Read side: reads are served from File.slice(), so only the requested byte
 * ranges are pulled into memory — header-only operations (e.g. readFileInfo)
 * never read the file body.
 */

import { ReadStream } from '@playcanvas/splat-transform';
import type { ProgressCallback, ReadFileSystem, ReadSource } from '@playcanvas/splat-transform';

// Reads go through a BYOB reader into pooled scratch buffers rather than
// File.slice().arrayBuffer(), which allocates a fresh ArrayBuffer per read.
// Gather-heavy passes (the streamed-SOG writer) read tens of GiB that way, and
// V8 collects the garbage late enough to add GBs to the tab's peak memory.
const SCRATCH_MIN_BYTES = 8 * 2 ** 20;
const SCRATCH_POOL_SIZE = 4;
const scratchPool: ArrayBuffer[] = [];
let byobSupported: boolean | undefined;

const acquireScratch = (bytes: number): ArrayBuffer => {
    const index = scratchPool.findIndex((buffer) => buffer.byteLength >= bytes);
    return index >= 0 ? scratchPool.splice(index, 1)[0] : new ArrayBuffer(Math.max(bytes, SCRATCH_MIN_BYTES));
};

const releaseScratch = (buffer: ArrayBuffer) => {
    // a detached buffer (byteLength 0) is not reusable
    if (buffer.byteLength > 0 && scratchPool.length < SCRATCH_POOL_SIZE) {
        scratchPool.push(buffer);
    }
};

const openByobReader = (blob: Blob): ReadableStreamBYOBReader | null => {
    if (byobSupported === false) {
        return null;
    }
    try {
        const reader = blob.stream().getReader({ mode: 'byob' });
        byobSupported = true;
        return reader;
    } catch {
        // Blob.stream() is not a byte stream in this browser
        byobSupported = false;
        return null;
    }
};

/** Copy bytes [start, end) of `file` into `target`; returns the byte count. */
const readFileRange = async (file: Blob, start: number, end: number, target: Uint8Array): Promise<number> => {
    const blob = file.slice(start, end);
    const reader = openByobReader(blob);
    if (!reader) {
        const data = new Uint8Array(await blob.arrayBuffer());
        target.set(data);
        return data.length;
    }

    const wanted = end - start;
    let scratch = acquireScratch(wanted);
    let filled = 0;
    try {
        while (filled < wanted) {
            const { value, done } = await reader.read(new Uint8Array(scratch, filled, wanted - filled));
            // each read transfers the scratch buffer into the returned view
            if (value) {
                scratch = value.buffer;
            }
            if (done || !value) {
                break;
            }
            filled += value.byteLength;
        }
        target.set(new Uint8Array(scratch, 0, filled));
        return filled;
    } finally {
        reader.releaseLock();
        releaseScratch(scratch);
    }
};

class BrowserFileReadStream extends ReadStream {
    private offset: number;
    private readonly end: number;
    private closed = false;

    constructor(
        private readonly file: File,
        start: number,
        end: number,
        private readonly progress?: ProgressCallback
    ) {
        super(end - start);
        this.offset = start;
        this.end = end;
    }

    async pull(target: Uint8Array): Promise<number> {
        if (this.closed || this.offset >= this.end || target.length === 0) {
            return 0;
        }

        const nextEnd = Math.min(this.end, this.offset + target.length);
        const length = await readFileRange(this.file, this.offset, nextEnd, target);
        this.offset = nextEnd;
        this.bytesRead += length;
        this.progress?.(this.bytesRead, this.expectedSize);

        return length;
    }

    close(): void {
        this.closed = true;
    }
}

export class BrowserFileReadSource implements ReadSource {
    readonly size: number;
    readonly seekable = true;
    private closed = false;

    constructor(
        private readonly file: File,
        private readonly progress?: ProgressCallback
    ) {
        this.size = file.size;
    }

    read(start = 0, end = this.size): ReadStream {
        if (this.closed) {
            throw new Error('Source has been closed');
        }

        return new BrowserFileReadStream(this.file, start, end, this.progress);
    }

    close(): void {
        this.closed = true;
    }
}

export class BrowserFileSystem implements ReadFileSystem {
    constructor(private readonly file: File) {}

    async createSource(filename: string, progress?: ProgressCallback): Promise<ReadSource> {
        if (filename !== this.file.name) {
            throw new Error(`Entry not found: ${filename}`);
        }

        return new BrowserFileReadSource(this.file, progress);
    }
}
