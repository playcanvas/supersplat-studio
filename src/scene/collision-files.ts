// Collision files coming into a project: a .glb mesh, or a voxel pair (.voxel.json and the
// .voxel.bin the viewer reads beside it), picked or dropped, then copied in.

import { listFiles } from './folder';

const VOXEL_JSON = '.voxel.json';
const VOXEL_BIN = '.voxel.bin';

/** A collision file in the project: its asset table and url. */
type CollisionFile = { kind: 'voxel' | 'mesh'; url: string };

/** Files that make a collision: one mesh, or a voxel pair. */
type CollisionFiles = { kind: 'mesh'; file: File } | { kind: 'voxel'; json: File; bin: File };

const ends = (file: File, ext: string) => file.name.toLowerCase().endsWith(ext);
const stem = (file: File, ext: string) => file.name.slice(0, -ext.length);

/**
 * Whether a file is collision, by its name: a .glb, or either half of a voxel pair.
 *
 * @param name - The file name.
 * @returns Whether it is.
 */
const isCollision = (name: string) => ['.glb', VOXEL_JSON, VOXEL_BIN].some((ext) => name.toLowerCase().endsWith(ext));

/**
 * The collision some files make, or why they make none: a scene has one collision, so they must
 * be one .glb, or a .voxel.json with the .voxel.bin of the same name.
 *
 * @param files - Collision files, by name.
 * @returns The collision, or the reason in words.
 */
const collisionFiles = (files: File[]): CollisionFiles | string => {
    const [glb] = files.filter((f) => ends(f, '.glb'));
    const [json] = files.filter((f) => ends(f, VOXEL_JSON));
    const [bin] = files.filter((f) => ends(f, VOXEL_BIN));
    if (files.length === 1 && glb) return { kind: 'mesh', file: glb };
    if (files.length === 2 && json && bin && stem(json, VOXEL_JSON) === stem(bin, VOXEL_BIN)) {
        return { kind: 'voxel', json, bin };
    }
    if (files.length === 1 && json)
        return `Add ${stem(json, VOXEL_JSON)}${VOXEL_BIN} with ${json.name}: the voxels are in it`;
    if (files.length === 1 && bin)
        return `Add ${stem(bin, VOXEL_BIN)}${VOXEL_JSON} with ${bin.name}: the viewer reads it first`;
    return 'A scene has one collision: add one .glb, or a .voxel.json with the .voxel.bin of the same name';
};

/**
 * Copies a voxel pair into a folder under one free name, as the viewer finds the .bin by the
 * .json's: its own, or with -2, -3 and so on, never overwriting either file.
 *
 * @param folder - The folder, opened for writing.
 * @param json - The .voxel.json.
 * @param bin - The .voxel.bin.
 * @returns The .json's name in the folder, then the .bin's.
 */
const copyVoxelsIn = async (folder: FileSystemDirectoryHandle, json: File, bin: File) => {
    const taken = new Set(await listFiles(folder));
    const base = stem(json, VOXEL_JSON);
    let name = base;
    for (let n = 2; taken.has(`${name}${VOXEL_JSON}`) || taken.has(`${name}${VOXEL_BIN}`); n++) name = `${base}-${n}`;
    const names = [`${name}${VOXEL_JSON}`, `${name}${VOXEL_BIN}`];
    for (const [i, file] of [json, bin].entries()) {
        const writable = await (await folder.getFileHandle(names[i], { create: true })).createWritable();
        await file.stream().pipeTo(writable);
    }
    return names;
};

/**
 * Asks for a collision's files: a .glb, or a voxel pair, both chosen.
 *
 * @returns The files, none if the user cancelled.
 */
const pickCollision = async (): Promise<FileSystemFileHandle[]> => {
    try {
        return await window.showOpenFilePicker({
            multiple: true,
            types: [
                {
                    description: 'Collision (.glb, or .voxel.json and .voxel.bin)',
                    accept: { 'application/octet-stream': ['.glb', '.json', '.bin'] }
                }
            ]
        });
    } catch (err) {
        if ((err as Error).name === 'AbortError') return [];
        throw err;
    }
};

/**
 * Where a voxel asset's .bin is, beside its .json.
 *
 * @param url - The .voxel.json's url.
 * @returns The .voxel.bin's.
 */
const voxelBin = (url: string) => url.replace(VOXEL_JSON, VOXEL_BIN);

export type { CollisionFile };
export { collisionFiles, copyVoxelsIn, isCollision, pickCollision, voxelBin };
