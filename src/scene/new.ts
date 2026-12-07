// A new experience: a folder and a splat, and no settings yet. Studio writes the document with
// every value explicit: one node, the splat on it, and once the viewer has framed the splat, a
// start camera from that view.

import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import { defaultSettings, importSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, GsplatFormat } from '@playcanvas/supersplat-viewer/settings';

import { listFiles, serveFolder } from './folder';
import { migrationInputs } from './load';
import type { OpenScene } from './load';

// the single-file formats a splat can be copied in from; a streamed SOG is a folder of files, so
// it has to be in the folder already
const SPLAT_TYPES = [
    {
        description: 'Gaussian splats',
        accept: { 'application/octet-stream': ['.ply', '.sog', '.spz', '.lcc2'] }
    }
];

/** What a folder chosen for a new experience already holds. */
type FolderContents = {
    /** It has a settings.json: an experience already, to open rather than create. */
    hasSettings: boolean;
    /** The splat it has (a streamed SOG's lod-meta.json first), or null. */
    splat: string | null;
};

/**
 * Looks at what a folder already holds.
 *
 * @param folder - The folder.
 * @returns Whether it has settings, and the splat it has.
 */
const inspectFolder = async (folder: FileSystemDirectoryHandle): Promise<FolderContents> => {
    const names = await listFiles(folder);
    return { hasSettings: names.includes('settings.json'), splat: migrationInputs(names).contentUrl ?? null };
};

/**
 * Asks for a splat file.
 *
 * @returns The file, or null if the user cancelled.
 */
const pickSplat = async (): Promise<FileSystemFileHandle | null> => {
    try {
        const [file] = await window.showOpenFilePicker({ types: SPLAT_TYPES });
        return file;
    } catch (err) {
        if ((err as Error).name === 'AbortError') return null;
        throw err;
    }
};

/**
 * Asks for splat files to import into a project: what can be used as is, and what can be
 * converted.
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
                    accept: { 'application/octet-stream': ['.ply', '.sog', '.spz', '.lcc2', '.splat', '.ksplat'] }
                }
            ]
        });
    } catch (err) {
        if ((err as Error).name === 'AbortError') return [];
        throw err;
    }
};

// the format of a splat file the picker offers, by its extension
const SPLAT_FORMATS: Record<string, GsplatFormat> = { ply: 'ply', sog: 'sog', spz: 'spz', lcc2: 'lcc2' };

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

/**
 * Starts a new experience in a folder: with a splat file, copied in, or else the folder's own.
 *
 * @param folder - The folder, opened for writing.
 * @param splat - A splat file to copy in, or null to use the one in the folder.
 * @returns The scene, unsaved.
 */
const createExperience = async (
    folder: FileSystemDirectoryHandle,
    splat: FileSystemFileHandle | null
): Promise<OpenScene> => {
    const names = await listFiles(folder);
    if (names.includes('settings.json')) {
        throw new Error(`${folder.name} already has a settings.json: open it instead`);
    }
    const { skyboxUrl, collisionUrl, contentUrl: found } = migrationInputs(names);
    const contentUrl = splat ? await copyIn(folder, splat) : found;
    if (!contentUrl) throw new Error(`${folder.name} has no splat: choose one to copy in`);

    // the viewer's defaults for the look, with no camera: the viewer frames the splat, and the
    // start camera is taken from there
    const document: ExperienceSettingsV3 = importSettings(
        { ...defaultSettings(), cameras: [] },
        { contentUrl, skyboxUrl, collisionUrl }
    );
    document.nodes = [{ name: 'Scene' }];

    const base = await serveFolder(folder, contentUrl);
    return {
        source: { kind: 'folder', name: folder.name, handle: folder, base },
        document,
        loadedVersion: 3,
        unsaved: true,
        original: null,
        created: splat ? [contentUrl] : [],
        complete: (viewer) => {
            const pose = getViewPose(viewer);
            return {
                ...document,
                elements: {
                    ...document.elements,
                    camera: [{ name: 'Start', node: 0, ...pose, fov: Math.round(pose.fov * 100) / 100 }]
                },
                start: { ...document.start, camera: 0 }
            };
        }
    };
};

export type { FolderContents };
export { copyIn, createExperience, inspectFolder, pickSplat, pickSplats, splatFormat };
