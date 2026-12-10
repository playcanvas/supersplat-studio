// Splat files coming into a project: picked, and copied into it.

import type { GsplatFormat } from '@playcanvas/supersplat-viewer/settings';

import { listFiles } from './folder';

/**
 * Asks for splat files to add to a project: PLY sources, and files the viewer reads as they are,
 * splat sequences (gsaf) among them.
 *
 * @returns The files, none if the user cancelled.
 */
const pickSplats = async (): Promise<FileSystemFileHandle[]> => {
    try {
        return await window.showOpenFilePicker({
            multiple: true,
            types: [
                {
                    description: 'Gaussian splats',
                    accept: { 'application/octet-stream': ['.ply', '.sog', '.spz', '.lcc2', '.gsaf'] }
                }
            ]
        });
    } catch (err) {
        if ((err as Error).name === 'AbortError') return [];
        throw err;
    }
};

// the format of a splat file the picker offers, by its extension
const SPLAT_FORMATS: Record<string, GsplatFormat> = { ply: 'ply', sog: 'sog', spz: 'spz', lcc2: 'lcc2', gsaf: 'gsaf' };

/**
 * The format of a single-file splat, from its name.
 *
 * @param name - The file name.
 * @returns The format, or null for one Studio can't add.
 */
const splatFormat = (name: string): GsplatFormat | null =>
    SPLAT_FORMATS[name.split('.').pop()?.toLowerCase() ?? ''] ?? null;

/**
 * Copies a file into a folder under its own name, or with -2, -3 and so on before the extension
 * if the folder has a file by that name already, which is never overwritten.
 *
 * @param folder - The folder, opened for writing.
 * @param source - The file: picked, or dropped.
 * @returns The name it has in the folder.
 */
const copyIn = async (folder: FileSystemDirectoryHandle, source: FileSystemFileHandle | File) => {
    const file = source instanceof File ? source : await source.getFile();
    const taken = new Set(await listFiles(folder));
    const dot = file.name.lastIndexOf('.');
    const [stem, ext] = dot > 0 ? [file.name.slice(0, dot), file.name.slice(dot)] : [file.name, ''];
    let name = file.name;
    for (let n = 2; taken.has(name); n++) name = `${stem}-${n}${ext}`;
    const writable = await (await folder.getFileHandle(name, { create: true })).createWritable();
    await file.stream().pipeTo(writable);
    return name;
};

export { copyIn, pickSplats, splatFormat };
