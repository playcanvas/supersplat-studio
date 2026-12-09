// The folders opened lately, newest first, kept in IndexedDB: a folder handle survives there
// between sessions, though the browser asks for permission again before Studio may read it.

const DB_NAME = 'supersplat-studio';
const STORE = 'recent';
const KEY = 'folders';
const LIMIT = 10;

type RecentFolder = {
    /** Names the folder in Studio's urls; kept while it stays on the list. */
    id: string;
    handle: FileSystemDirectoryHandle;
    name: string;
    /** When it was last opened, in ms since the epoch. */
    openedAt: number;
};

const openDb = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });

const run = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) => {
    const db = await openDb();
    try {
        return await new Promise<T>((resolve, reject) => {
            const request = work(db.transaction(STORE, mode).objectStore(STORE));
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    } finally {
        db.close();
    }
};

/** The recent folders, newest first. One remembered before folders had ids is given one. */
const listRecent = async (): Promise<RecentFolder[]> =>
    ((await run<RecentFolder[] | undefined>('readonly', (store) => store.get(KEY))) ?? [])
        .filter((f) => f.handle)
        .map((f) => (f.id ? f : { ...f, id: crypto.randomUUID() }));

const save = (folders: RecentFolder[]) => run('readwrite', (store) => store.put(folders, KEY));

// The list without the folder, and the folder's entry if it had one: handles are compared by
// the entry they point at
const without = async (folders: RecentFolder[], handle: FileSystemDirectoryHandle) => {
    const keep: RecentFolder[] = [];
    let found: RecentFolder | null = null;
    for (const folder of folders) {
        if (await folder.handle.isSameEntry(handle)) found = folder;
        else keep.push(folder);
    }
    return { keep, found };
};

/**
 * Puts a folder at the top of the list, keeping its id if it was on it.
 *
 * @param handle - The folder just opened.
 * @returns The list, the folder first.
 */
const addRecent = async (handle: FileSystemDirectoryHandle) => {
    const { keep, found } = await without(await listRecent(), handle);
    const folders = [
        { id: found?.id ?? crypto.randomUUID(), handle, name: handle.name, openedAt: Date.now() },
        ...keep
    ];
    await save(folders.slice(0, LIMIT));
    return folders.slice(0, LIMIT);
};

/**
 * Takes a folder off the list, as when it is gone or the user refused it.
 *
 * @param handle - The folder.
 * @returns The list.
 */
const removeRecent = async (handle: FileSystemDirectoryHandle) => {
    const { keep } = await without(await listRecent(), handle);
    await save(keep);
    return keep;
};

/**
 * Asks for read and write access to a remembered folder, which the browser grants again each
 * session. Call it from a click: the browser shows its prompt only for a user gesture.
 *
 * @param handle - The folder.
 * @returns Whether access was granted.
 */
const requestAccess = async (handle: FileSystemDirectoryHandle) => {
    const options = { mode: 'readwrite' as const };
    if ((await handle.queryPermission(options)) === 'granted') return true;
    return (await handle.requestPermission(options)) === 'granted';
};

/**
 * Keeps a value (such as a file handle) in Studio's database under a key of its own, beside the
 * recent list.
 *
 * @param key - The key, not the recent list's.
 * @param value - The value, or undefined to forget it.
 */
const remember = async (key: string, value: unknown) => {
    if (value === undefined) await run('readwrite', (store) => store.delete(key));
    else await run('readwrite', (store) => store.put(value, key));
};

/**
 * A value kept with {@link remember}.
 *
 * @param key - Its key.
 * @returns The value, or undefined.
 */
const recall = <T>(key: string) => run<T | undefined>('readonly', (store) => store.get(key));

export type { RecentFolder };
export { addRecent, listRecent, recall, remember, removeRecent, requestAccess };
