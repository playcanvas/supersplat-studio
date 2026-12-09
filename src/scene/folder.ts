// Scene folders on disk, through the File System Access API. The viewer loads a folder's files
// from urls under <base>__folder/<id>/. The service worker (public/studio-sw.js) catches those
// requests and asks this page for each file: the read permission the user grants a folder
// belongs to the page, not to the worker.

const SW_URL = `${import.meta.env.BASE_URL}studio-sw.js`;

// How long to wait for the worker to take control of the page before giving up
const CONTROL_TIMEOUT = 5000;

// the folders this page has open, by id
const folders = new Map<string, FileSystemDirectoryHandle>();

// Reads a file at a path inside a folder
const readFile = async (root: FileSystemDirectoryHandle, path: string) => {
    const parts = path.split('/').filter(Boolean);
    let dir = root;
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    return (await dir.getFileHandle(parts[parts.length - 1])).getFile();
};

// Answers the worker's reads, for the folders this page has open
const onWorkerMessage = (event: MessageEvent) => {
    const { type, id, path } = event.data ?? {};
    if (type !== 'studio-read') return;
    const port = event.ports[0];
    const root = folders.get(id);
    if (!root) {
        port.postMessage({ missing: true });
        return;
    }
    readFile(root, path).then(
        (file) => port.postMessage({ file }),
        (err: Error) => {
            console.warn(`Studio could not read ${path} from ${root.name}:`, err);
            port.postMessage({ error: `${path}: ${err.message}` });
        }
    );
};

let ready: Promise<void> | null = null;

// Registers the service worker once, and waits until it controls this page. A page loaded
// without a controller (a hard reload) asks the worker to take it over
const ensureWorker = () => {
    ready ??= (async () => {
        if (!('serviceWorker' in navigator)) {
            throw new Error('This browser has no service workers, which Studio needs to show a folder');
        }
        const { serviceWorker } = navigator;
        serviceWorker.addEventListener('message', onWorkerMessage);
        serviceWorker.startMessages();
        await serviceWorker.register(SW_URL, { scope: import.meta.env.BASE_URL });
        const registration = await serviceWorker.ready;
        if (!serviceWorker.controller) {
            const controlled = new Promise<void>((resolve) => {
                serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
            });
            registration.active?.postMessage({ type: 'studio-claim' });
            const timedOut = new Promise<never>((_, reject) => {
                setTimeout(
                    () =>
                        reject(
                            new Error("Studio's service worker isn't serving this page. Reload it (⌘R) and try again.")
                        ),
                    CONTROL_TIMEOUT
                );
            });
            await Promise.race([controlled, timedOut]);
        }
    })();
    // a failure is reported, and the next attempt starts again
    ready.catch(() => {
        ready = null;
    });
    return ready;
};

/**
 * Serves a folder to the viewer.
 *
 * @param handle - The folder.
 * @param probe - A file the folder has, fetched once to check the worker serves it. A new
 * experience's folder may have none to fetch.
 * @returns The url its files are served under, ending in a slash.
 */
const serveFolder = async (handle: FileSystemDirectoryHandle, probe?: string) => {
    await ensureWorker();
    const id = crypto.randomUUID();
    folders.set(id, handle);
    const base = new URL(`${import.meta.env.BASE_URL}__folder/${id}/`, location.href).href;
    if (!probe) return base;

    // A request the worker doesn't take reaches the web server instead, which answers with the
    // app's own page (or a 404): the engine would then report a broken file. DevTools' "Bypass
    // for network" does that while the page still shows a controller
    const response = await fetch(new URL(probe, base), { cache: 'no-store' });
    const type = response.headers.get('content-type') ?? '';
    if (!response.ok || type.startsWith('text/html')) {
        folders.delete(id);
        throw new Error(
            "Studio's service worker isn't serving this folder's files. If DevTools is open, untick Application → Service workers → Bypass for network, then try again."
        );
    }
    return base;
};

/** The names of the files directly in a folder. */
const listFiles = async (handle: FileSystemDirectoryHandle) => {
    const names: string[] = [];
    for await (const [name, entry] of handle.entries()) {
        if (entry.kind === 'file') names.push(name);
    }
    return names;
};

const readText = async (handle: FileSystemDirectoryHandle, name: string) => {
    const file = await (await handle.getFileHandle(name)).getFile();
    return file.text();
};

const writeText = async (handle: FileSystemDirectoryHandle, name: string, text: string) => {
    const writable = await (await handle.getFileHandle(name, { create: true })).createWritable();
    await writable.write(text);
    await writable.close();
};

/** Removes a file or folder from a folder; one already gone is no error. */
const removeEntry = async (handle: FileSystemDirectoryHandle, name: string) => {
    try {
        await handle.removeEntry(name, { recursive: true });
    } catch (err) {
        if ((err as Error).name !== 'NotFoundError') throw err;
    }
};

/** The size in bytes of a file or folder in a folder, or 0 when it has gone. */
const entryBytes = async (handle: FileSystemDirectoryHandle, name: string): Promise<number> => {
    for await (const [entryName, entry] of handle.entries()) {
        if (entryName !== name) continue;
        if (entry.kind === 'file') return (await (entry as FileSystemFileHandle).getFile()).size;
        let bytes = 0;
        for await (const [child] of (entry as FileSystemDirectoryHandle).entries()) {
            bytes += await entryBytes(entry as FileSystemDirectoryHandle, child);
        }
        return bytes;
    }
    return 0;
};

export { entryBytes, listFiles, readText, removeEntry, serveFolder, writeText };
