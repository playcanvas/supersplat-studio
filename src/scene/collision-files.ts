// Collision files coming into a project: a .glb mesh, or a voxel pair (.voxel.json and the
// .voxel.bin the viewer reads beside it, with the .voxel.light.bin of a v2 pair's lighting),
// picked or dropped, then copied in.

import { listFiles } from './folder';

const VOXEL_JSON = '.voxel.json';
const VOXEL_BIN = '.voxel.bin';
const VOXEL_LIGHT_BIN = '.voxel.light.bin';

/** A collision file in the project: its asset table and url. */
type CollisionFile = { kind: 'voxel' | 'mesh'; url: string };

/** Files that make a collision: one mesh, or a voxel pair and its lighting, if it has any. */
type CollisionFiles = { kind: 'mesh'; file: File } | { kind: 'voxel'; json: File; bin: File; light?: File };

const ends = (file: File, ext: string) => file.name.toLowerCase().endsWith(ext);
const stem = (file: File, ext: string) => file.name.slice(0, -ext.length);

/**
 * Whether a file is collision, by its name: a .glb, either half of a voxel pair, or its lighting.
 *
 * @param name - The file name.
 * @returns Whether it is.
 */
const isCollision = (name: string) =>
    ['.glb', VOXEL_JSON, VOXEL_BIN, VOXEL_LIGHT_BIN].some((ext) => name.toLowerCase().endsWith(ext));

/**
 * The collision some files make, or why they make none: a scene has one collision, so they must
 * be one .glb, or a .voxel.json with the .voxel.bin of the same name (and the .voxel.light.bin, if
 * it has lighting).
 *
 * @param files - Collision files, by name.
 * @returns The collision, or the reason in words.
 */
const collisionFiles = (files: File[]): CollisionFiles | string => {
    const [glb] = files.filter((f) => ends(f, '.glb'));
    const [json] = files.filter((f) => ends(f, VOXEL_JSON));
    const [bin] = files.filter((f) => ends(f, VOXEL_BIN));
    const [light] = files.filter((f) => ends(f, VOXEL_LIGHT_BIN));
    if (files.length === 1 && glb) return { kind: 'mesh', file: glb };
    if (
        files.length === (light ? 3 : 2) &&
        json &&
        bin &&
        stem(json, VOXEL_JSON) === stem(bin, VOXEL_BIN) &&
        (!light || stem(light, VOXEL_LIGHT_BIN) === stem(json, VOXEL_JSON))
    ) {
        return { kind: 'voxel', json, bin, light };
    }
    if (files.length === 1 && json)
        return `Add ${stem(json, VOXEL_JSON)}${VOXEL_BIN} with ${json.name}: the voxels are in it`;
    if (files.length === 1 && bin)
        return `Add ${stem(bin, VOXEL_BIN)}${VOXEL_JSON} with ${bin.name}: the viewer reads it first`;
    return 'A scene has one collision: add one .glb, or a .voxel.json with the .voxel.bin of the same name';
};

/**
 * Copies a voxel pair (and its lighting, if it has any) into a folder under one free name, as the
 * viewer finds the .bin and .light.bin by the .json's: its own, or with -2, -3 and so on, never
 * overwriting any of them.
 *
 * @param folder - The folder, opened for writing.
 * @param json - The .voxel.json.
 * @param bin - The .voxel.bin.
 * @param light - The .voxel.light.bin, if it has lighting.
 * @returns The .json's name in the folder, then the .bin's, then the .light.bin's if copied.
 */
const copyVoxelsIn = async (folder: FileSystemDirectoryHandle, json: File, bin: File, light?: File) => {
    const taken = new Set(await listFiles(folder));
    const base = stem(json, VOXEL_JSON);
    let name = base;
    for (let n = 2; voxelFiles(`${name}${VOXEL_JSON}`).some((f) => taken.has(f)); n++) name = `${base}-${n}`;
    const files = light ? [json, bin, light] : [json, bin];
    const names = voxelFiles(`${name}${VOXEL_JSON}`).slice(0, files.length);
    for (const [i, file] of files.entries()) {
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
                    description: 'Collision (.glb, or .voxel.json and .voxel.bin, with .voxel.light.bin)',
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

/**
 * A voxel asset's files: its .json, the .bin beside it, and the .light.bin of its lighting, which
 * a pair without lighting doesn't have.
 *
 * @param url - The .voxel.json's url.
 * @returns The .json's, the .bin's and the .light.bin's.
 */
const voxelFiles = (url: string) => [url, voxelBin(url), url.replace(VOXEL_JSON, VOXEL_LIGHT_BIN)];

export type { CollisionFile };
export { collisionFiles, copyVoxelsIn, isCollision, pickCollision, voxelBin, voxelFiles };
