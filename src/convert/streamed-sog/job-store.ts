/**
 * File IO for streamed-SOG jobs: job.json, verifying level PLYs on resume,
 * choosing names that don't collide with the user's own files, and finding
 * unfinished jobs in a working folder.
 *
 * Layout inside the working folder the user picked:
 *   supersplat-temp-<name>/job.json, lod0.ply … lodN.ply   (this job's temp folder)
 *   <name>/lod-meta.json + chunk folders, or <name>.zip    (the output)
 */

import type { DirectoryFileSystem } from '../directory-file-system';

import { JOB_FILENAME, TEMP_DIR_PREFIX, levelCounts, levelFilename, nextStage, parseJob, tempDirName } from './plan';
import type { Job } from './plan';

const PLY_HEADER_PEEK_BYTES = 64 * 1024;

const PLY_TYPE_BYTES: Record<string, number> = {
    char: 1,
    uchar: 1,
    int8: 1,
    uint8: 1,
    short: 2,
    ushort: 2,
    int16: 2,
    uint16: 2,
    int: 4,
    uint: 4,
    int32: 4,
    uint32: 4,
    float: 4,
    float32: 4,
    double: 8,
    float64: 8
};

export const readJob = async (tempFs: DirectoryFileSystem): Promise<Job | null> => {
    if (!(await tempFs.exists(JOB_FILENAME))) {
        return null;
    }
    return parseJob(await (await tempFs.getFile(JOB_FILENAME)).text());
};

/** Replace job.json; createWritable() commits on close, so a crash keeps the previous version. */
export const writeJob = async (tempFs: DirectoryFileSystem, job: Job): Promise<void> => {
    const writer = await tempFs.createWriter(JOB_FILENAME);
    try {
        await writer.write(new TextEncoder().encode(JSON.stringify(job, null, 2)));
        await writer.close();
    } catch (error) {
        await writer.abort();
        throw error;
    }
};

/**
 * Vertex count of a single-element binary PLY whose size matches its header
 * exactly, else null (missing, truncated, empty, or not such a PLY).
 */
export const readPlyVertexCount = async (file: File): Promise<number | null> => {
    const head = new TextDecoder('latin1').decode(await file.slice(0, PLY_HEADER_PEEK_BYTES).arrayBuffer());
    const end = head.indexOf('end_header\n');
    if (!head.startsWith('ply\n') || end < 0) {
        return null;
    }
    const lines = head.slice(0, end).split('\n');
    const elements = lines.filter((line) => line.startsWith('element '));
    const vertex = /^element vertex (\d+)$/.exec(elements[0] ?? '');
    if (elements.length !== 1 || !vertex) {
        return null;
    }
    let stride = 0;
    for (const line of lines.filter((l) => l.startsWith('property '))) {
        const bytes = PLY_TYPE_BYTES[line.split(' ')[1]];
        if (bytes === undefined) {
            return null;
        }
        stride += bytes;
    }
    const count = Number(vertex[1]);
    return file.size === end + 'end_header\n'.length + count * stride ? count : null;
};

/**
 * The first finished level whose PLY is missing or doesn't match the count
 * job.json recorded for it, or null when every finished level checks out.
 * (getFileHandle({ create: true }) creates an empty file before the write
 * commits, so an interrupted write leaves a 0-byte file that fails here.)
 */
export const firstInvalidLevel = async (job: Job, tempFs: DirectoryFileSystem): Promise<number | null> => {
    const counts = levelCounts(job);
    for (let level = 0; level < counts.length; level++) {
        const filename = levelFilename(level);
        if (!(await tempFs.exists(filename))) {
            return level;
        }
        if ((await readPlyVertexCount(await tempFs.getFile(filename))) !== counts[level]) {
            return level;
        }
    }
    return null;
};

/** Delete swap files a killed writer left behind. */
export const removeSwapFiles = async (tempFs: DirectoryFileSystem): Promise<void> => {
    for (const name of await tempFs.list()) {
        if (name.endsWith('.crswap')) {
            await tempFs.remove(name);
        }
    }
};

const sanitizeName = (filename: string): string => {
    const base = filename
        .replace(/\.[^.]+$/, '')
        .replace(/[\\/:*?"<>|]/g, '_')
        .trim();
    return base || 'scene';
};

/**
 * An output name for `inputName` that collides with nothing in the working
 * folder: no `<name>`, `<name>.zip`, or `supersplat-temp-<name>` exists yet.
 */
export const chooseJobName = async (workingFs: DirectoryFileSystem, inputName: string): Promise<string> => {
    const base = sanitizeName(inputName);
    for (let n = 1; ; n++) {
        const name = n === 1 ? base : `${base} (${n})`;
        const taken = await Promise.all([name, `${name}.zip`, tempDirName(name)].map((path) => workingFs.exists(path)));
        if (!taken.some(Boolean)) {
            return name;
        }
    }
};

/**
 * Unfinished jobs in a working folder: temp folders holding a readable job.json
 * with a stage left to run. (A finished job's folder remains when it kept its work files.)
 */
export const findJobs = async (workingFs: DirectoryFileSystem): Promise<Job[]> => {
    const jobs: Job[] = [];
    for (const name of await workingFs.list()) {
        if (!name.startsWith(TEMP_DIR_PREFIX)) {
            continue;
        }
        try {
            const job = await readJob(await workingFs.subdirectory(name));
            if (job && tempDirName(job.name) === name && nextStage(job)) {
                jobs.push(job);
            }
        } catch {
            // not a folder, or not a job of ours
        }
    }
    return jobs;
};
