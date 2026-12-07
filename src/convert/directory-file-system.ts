/**
 * splat-transform read/write filesystem over a FileSystemDirectoryHandle (a
 * folder picked with showDirectoryPicker, or a subfolder of one).
 *
 * Paths are slash-separated and relative to the folder; a leading slash is
 * ignored (splat-transform's writers resolve output paths with `pathe`, which
 * yields absolute-looking paths in the browser). `..` is rejected.
 *
 * Writes are coalesced into 8 MiB stream writes: each
 * FileSystemWritableFileStream.write() is a round trip to the browser process.
 * Like createWritable() itself, a writer commits on close() and discards its
 * output on abort().
 */

import type { FileSystem, ProgressCallback, ReadFileSystem, ReadSource, Writer } from '@playcanvas/splat-transform';

import { BrowserFileReadSource } from './browser-file-system';

const WRITE_COALESCE_BYTES = 8 * 2 ** 20;

// FileSystemDirectoryHandle's async iterators live in TypeScript's
// DOM.AsyncIterable lib, which this project doesn't include
type IterableDirectoryHandle = FileSystemDirectoryHandle & { keys(): AsyncIterableIterator<string> };

export const splitPath = (path: string): string[] => {
    const parts = path.split('/').filter((part) => part !== '' && part !== '.');
    if (parts.includes('..')) {
        throw new Error(`Path must not contain '..': ${path}`);
    }
    return parts;
};

const isMissing = (error: unknown) =>
    error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError');

// An open FileSystemWritableFileStream locks its file (and so its folder against
// removal) until it is closed or aborted. A stream left open in a terminated
// worker keeps the lock for a while, so a remove or a new writer can briefly
// fail with NoModificationAllowedError.
const isLocked = (error: unknown) => error instanceof DOMException && error.name === 'NoModificationAllowedError';

export type DirectoryFileSystemOptions = {
    /** Retries, and the delay between them, while an entry is locked. */
    lockRetries?: number;
    lockRetryDelayMs?: number;
};

const DEFAULT_OPTIONS: Required<DirectoryFileSystemOptions> = { lockRetries: 20, lockRetryDelayMs: 250 };

const retryWhileLocked = async <T>(
    options: Required<DirectoryFileSystemOptions>,
    operation: () => Promise<T>
): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
        try {
            return await operation();
        } catch (error) {
            if (!isLocked(error) || attempt >= options.lockRetries) {
                throw error;
            }
            await new Promise((resolve) => setTimeout(resolve, options.lockRetryDelayMs));
        }
    }
};

// writers not yet closed or aborted, in this JS context (page or worker)
const openWriters = new Set<CoalescingWriter>();

/**
 * Abort every writer still open in this context, releasing their file locks
 * and discarding their partial output. A worker calls this before it is
 * terminated, so the files it was writing can be removed or rewritten at once.
 */
export const abortOpenWriters = async (): Promise<void> => {
    await Promise.all([...openWriters].map((writer) => writer.abort().catch(() => undefined)));
};

class CoalescingWriter implements Writer {
    bytesWritten = 0;
    private staged: Uint8Array | null = null;
    private fill = 0;
    private done = false;

    constructor(private readonly stream: FileSystemWritableFileStream) {
        openWriters.add(this);
    }

    async write(data: Uint8Array): Promise<void> {
        this.bytesWritten += data.length;
        let offset = 0;
        while (offset < data.length) {
            if (this.fill === 0 && data.length - offset >= WRITE_COALESCE_BYTES) {
                // large write: pass straight through
                await this.stream.write(data.subarray(offset) as Uint8Array<ArrayBuffer>);
                return;
            }
            this.staged ??= new Uint8Array(WRITE_COALESCE_BYTES);
            const count = Math.min(WRITE_COALESCE_BYTES - this.fill, data.length - offset);
            this.staged.set(data.subarray(offset, offset + count), this.fill);
            this.fill += count;
            offset += count;
            if (this.fill === WRITE_COALESCE_BYTES) {
                await this.flush();
            }
        }
    }

    private async flush(): Promise<void> {
        if (this.staged && this.fill > 0) {
            // the stream has consumed the bytes once write() resolves, so the
            // staging buffer can be reused afterwards
            await this.stream.write(this.staged.subarray(0, this.fill) as Uint8Array<ArrayBuffer>);
            this.fill = 0;
        }
    }

    async close(): Promise<void> {
        if (!this.done) {
            try {
                await this.flush();
                this.done = true;
                await this.stream.close();
            } finally {
                openWriters.delete(this);
            }
        }
    }

    async abort(): Promise<void> {
        if (!this.done) {
            this.done = true;
            try {
                await this.stream.abort();
            } finally {
                openWriters.delete(this);
            }
        }
    }
}

export class DirectoryFileSystem implements FileSystem, ReadFileSystem {
    private readonly options: Required<DirectoryFileSystemOptions>;

    constructor(
        readonly root: FileSystemDirectoryHandle,
        options: DirectoryFileSystemOptions = {}
    ) {
        this.options = { ...DEFAULT_OPTIONS, ...options };
    }

    private async directory(parts: string[], create: boolean): Promise<FileSystemDirectoryHandle> {
        let dir = this.root;
        for (const part of parts) {
            dir = await dir.getDirectoryHandle(part, { create });
        }
        return dir;
    }

    private async fileHandle(path: string, create: boolean): Promise<FileSystemFileHandle> {
        const parts = splitPath(path);
        if (parts.length === 0) {
            throw new Error(`Not a file path: '${path}'`);
        }
        const dir = await this.directory(parts.slice(0, -1), create);
        return dir.getFileHandle(parts[parts.length - 1], { create });
    }

    async createWriter(filename: string): Promise<Writer> {
        const handle = await this.fileHandle(filename, true);
        return new CoalescingWriter(await retryWhileLocked(this.options, () => handle.createWritable()));
    }

    async mkdir(path: string): Promise<void> {
        await this.directory(splitPath(path), true);
    }

    async createSource(filename: string, progress?: ProgressCallback): Promise<ReadSource> {
        return new BrowserFileReadSource(await this.getFile(filename), progress);
    }

    async getFile(path: string): Promise<File> {
        return (await this.fileHandle(path, false)).getFile();
    }

    /** A filesystem rooted at a subfolder, created if missing. */
    async subdirectory(path: string): Promise<DirectoryFileSystem> {
        return new DirectoryFileSystem(await this.directory(splitPath(path), true), this.options);
    }

    /** Whether a file or folder exists at `path`. */
    async exists(path: string): Promise<boolean> {
        const parts = splitPath(path);
        if (parts.length === 0) {
            return true;
        }
        try {
            const dir = await this.directory(parts.slice(0, -1), false);
            const name = parts[parts.length - 1];
            try {
                await dir.getFileHandle(name);
            } catch (error) {
                if (!isMissing(error)) {
                    throw error;
                }
                await dir.getDirectoryHandle(name);
            }
            return true;
        } catch (error) {
            if (isMissing(error)) {
                return false;
            }
            throw error;
        }
    }

    /** Entry names directly inside the folder at `path`. */
    async list(path = ''): Promise<string[]> {
        const dir = (await this.directory(splitPath(path), false)) as IterableDirectoryHandle;
        const names: string[] = [];
        for await (const name of dir.keys()) {
            names.push(name);
        }
        return names;
    }

    /** Delete the file or folder (recursively) at `path`; missing is not an error. */
    async remove(path: string): Promise<void> {
        const parts = splitPath(path);
        if (parts.length === 0) {
            throw new Error('Refusing to remove the root folder');
        }
        try {
            const dir = await this.directory(parts.slice(0, -1), false);
            await retryWhileLocked(this.options, () => dir.removeEntry(parts[parts.length - 1], { recursive: true }));
        } catch (error) {
            if (!isMissing(error)) {
                throw error;
            }
        }
    }
}
