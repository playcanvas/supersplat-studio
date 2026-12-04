// A new experience: a folder with a splat in it and no settings yet. Studio writes the document
// with every value explicit: one node, the splat on it, and once the viewer has framed the splat,
// a start camera from that view.

import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import { defaultSettings, importSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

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

// Copies a file into the folder under its own name
const copyIn = async (folder: FileSystemDirectoryHandle, source: FileSystemFileHandle) => {
    const file = await source.getFile();
    const writable = await (await folder.getFileHandle(file.name, { create: true })).createWritable();
    await file.stream().pipeTo(writable);
    return file.name;
};

/**
 * Starts a new experience in a folder. The folder's own splat is used if it has one (a streamed
 * SOG's lod-meta.json first); otherwise the user picks a file, which is copied in.
 *
 * @param folder - The folder, opened for writing.
 * @returns The scene, unsaved. Null if the user cancelled the file picker.
 */
const createExperience = async (folder: FileSystemDirectoryHandle): Promise<OpenScene | null> => {
    const names = await listFiles(folder);
    if (names.includes('settings.json')) {
        throw new Error(`${folder.name} already has a settings.json: open it instead`);
    }
    const { skyboxUrl, collisionUrl, ...found } = migrationInputs(names);
    let { contentUrl } = found;
    if (!contentUrl) {
        let picked: FileSystemFileHandle[];
        try {
            picked = await window.showOpenFilePicker({ types: SPLAT_TYPES });
        } catch (err) {
            if ((err as Error).name === 'AbortError') return null;
            throw err;
        }
        contentUrl = await copyIn(folder, picked[0]);
    }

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

export { createExperience };
