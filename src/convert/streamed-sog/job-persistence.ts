/**
 * Remembers streamed-SOG jobs across reloads, one IndexedDB record per job
 * (keyed by Job.id): the working-folder and input handles
 * (structured-cloneable), the input's header info, and a snapshot of
 * job.json. The snapshot lets the page show a paused or interrupted job
 * straight away, before folder permission is re-granted.
 *
 * Each tab also remembers which job it has open (sessionStorage, which
 * survives a reload but not closing the tab), so several tabs can each run
 * their own job.
 */

import type { Job } from './plan';

export type InputInfo = {
    format: string;
    /** Gaussians in the finest level, from the header (before filtering). */
    count: number;
    shBands: number;
    size: number;
};

export type SavedJob = {
    name: string;
    workingDir: FileSystemDirectoryHandle;
    /** Only needed until the prepare stage has finished. */
    input?: FileSystemFileHandle;
    inputInfo: InputInfo;
    snapshot: Job;
    /** Still true on load (with no tab holding the job) means its tab closed while a stage was running. */
    running: boolean;
};

export type JobPersistence = {
    list(): Promise<SavedJob[]>;
    /** Stores the record under job.snapshot.id. */
    save(job: SavedJob): Promise<void>;
    remove(id: string): Promise<void>;
};

/** The job this tab has open. */
export type TabJob = {
    get(): string | null;
    set(id: string | null): void;
};

const DB_NAME = 'supersplat-streamed-sog';
const STORE = 'jobs';

const request = <T>(req: IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });

const openDb = (): Promise<IDBDatabase> => {
    // version 1 kept a single record; its job is still found through its folder's job.json
    const open = indexedDB.open(DB_NAME, 2);
    open.onupgradeneeded = () => {
        if (open.result.objectStoreNames.contains(STORE)) {
            open.result.deleteObjectStore(STORE);
        }
        open.result.createObjectStore(STORE);
    };
    return request(open);
};

const withStore = async <T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await openDb();
    try {
        return await request(body(db.transaction(STORE, mode).objectStore(STORE)));
    } finally {
        db.close();
    }
};

export const indexedDbJobPersistence: JobPersistence = {
    list: async () => (await withStore('readonly', (store) => store.getAll())) as SavedJob[],
    save: async (job) => {
        await withStore('readwrite', (store) => store.put(job, job.snapshot.id));
    },
    remove: async (id) => {
        await withStore('readwrite', (store) => store.delete(id));
    }
};

const TAB_JOB_KEY = 'supersplat-streamed-sog-job';

export const sessionTabJob: TabJob = {
    get: () => sessionStorage.getItem(TAB_JOB_KEY),
    set: (id) => (id === null ? sessionStorage.removeItem(TAB_JOB_KEY) : sessionStorage.setItem(TAB_JOB_KEY, id))
};
