// The folders opened lately, newest first, kept in IndexedDB: a folder handle survives there
// between sessions, though the browser asks for permission again before Studio may read it.

const DB_NAME = 'supersplat-studio';
const STORE = 'recent';
const KEY = 'folders';
const LIMIT = 10;

type RecentFolder = {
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

/** The recent folders, newest first. */
const listRecent = async (): Promise<RecentFolder[]> =>
    ((await run<RecentFolder[] | undefined>('readonly', (store) => store.get(KEY))) ?? []).filter((f) => f.handle);

const save = (folders: RecentFolder[]) => run('readwrite', (store) => store.put(folders, KEY));

// The list without the folder: handles are compared by the entry they point at
const without = async (folders: RecentFolder[], handle: FileSystemDirectoryHandle) => {
    const keep: RecentFolder[] = [];
    for (const folder of folders) {
        if (!(await folder.handle.isSameEntry(handle))) keep.push(folder);
    }
    return keep;
};

/**
 * Puts a folder at the top of the list.
 *
 * @param handle - The folder just opened.
 * @returns The list.
 */
const addRecent = async (handle: FileSystemDirectoryHandle) => {
    const folders = [
        { handle, name: handle.name, openedAt: Date.now() },
        ...(await without(await listRecent(), handle))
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
    const folders = await without(await listRecent(), handle);
    await save(folders);
    return folders;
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

export type { RecentFolder };
export { addRecent, listRecent, removeRecent, requestAccess };
