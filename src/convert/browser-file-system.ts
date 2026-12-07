/**
 * Browser File-backed implementations of the @playcanvas/splat-transform
 * filesystem abstractions.
 *
 * Read side: reads are served from File.slice(), so only the requested byte
 * ranges are pulled into memory — header-only operations (e.g. readFileInfo)
 * never read the file body.
 *
 * Write side: a FileSystemFileHandle (from showSaveFilePicker) backs a
 * splat-transform Writer, so output streams to disk instead of accumulating
 * in memory. The File System Access API only commits the file on close(),
 * so an aborted write never leaves a truncated file behind.
 */

import { ReadStream } from '@playcanvas/splat-transform';
import type { FileSystem, ProgressCallback, ReadFileSystem, ReadSource, Writer } from '@playcanvas/splat-transform';

// window.showSaveFilePicker is WICG File System Access — shipped in
// Chromium but not yet in TypeScript's lib.dom.
type SaveFilePickerOptions = {
    suggestedName?: string;
    types?: { description?: string; accept: Record<string, string[]> }[];
};

declare global {
    // global augmentation requires declaration merging, which only interfaces support
     
    interface Window {
        showSaveFilePicker?: (options?: SaveFilePickerOptions) => Promise<FileSystemFileHandle>;
    }
}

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

class FileHandleWriter implements Writer {
    bytesWritten = 0;
    private done = false;

    constructor(private readonly stream: FileSystemWritableFileStream) {}

    async write(data: Uint8Array): Promise<void> {
        // splat-transform hands out Uint8Array<ArrayBufferLike>; the stream API
        // wants a plain ArrayBuffer view (the data never comes from a SAB)
        await this.stream.write(data as Uint8Array<ArrayBuffer>);
        this.bytesWritten += data.length;
    }

    async close(): Promise<void> {
        if (!this.done) {
            this.done = true;
            await this.stream.close();
        }
    }

    async abort(): Promise<void> {
        if (!this.done) {
            this.done = true;
            await this.stream.abort();
        }
    }
}

/**
 * Write-side FileSystem over a single user-picked file handle. The convert
 * page's output formats each produce exactly one file (.ply, .sog bundle,
 * .html bundle, .csv — voxel output is routed through a ZipFileSystem), so a
 * second createWriter call indicates a bug rather than a supported layout.
 */
export class FileHandleFileSystem implements FileSystem {
    private writer: FileHandleWriter | null = null;

    constructor(private readonly handle: FileSystemFileHandle) {}

    async createWriter(filename: string): Promise<Writer> {
        if (this.writer) {
            throw new Error(`Cannot write '${filename}': the selected output file is already being written`);
        }

        this.writer = new FileHandleWriter(await this.handle.createWritable());
        return this.writer;
    }

    async mkdir(): Promise<void> {
        // single-file target: directories have no meaning
    }

    /** Discard any partial output (safe to call whether or not a write started). */
    async abort(): Promise<void> {
        await this.writer?.abort();
    }
}

/**
 * Prompt the user for a save destination via the File System Access API.
 * Returns null when the user cancels. Must be called from a user gesture.
 */
export async function pickSaveFile(
    suggestedName: string,
    extension: string,
    options: { mimeType?: string; description?: string } = {}
): Promise<FileSystemFileHandle | null> {
    if (!window.showSaveFilePicker) {
        throw new Error('The File System Access API is not available in this browser');
    }

    try {
        return await window.showSaveFilePicker({
            suggestedName,
            types: [
                {
                    description: options.description,
                    accept: { [options.mimeType ?? 'application/octet-stream']: [extension] }
                }
            ]
        });
    } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') {
            return null;
        }
        throw error;
    }
}

export function supportsSaveFilePicker(): boolean {
    return typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function';
}
