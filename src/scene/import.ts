// Importing a published scene: a folder holding settings.json in any version (v1 and v2 as
// superspl.at serves them, or v3) and the files it shows, made into a new project. The files are
// copied into its build folder and the settings migrated to v3 by the viewer, so the scene is as
// viewer 1.44.0 showed it. From then on it's a project like any other.

import { importSettings } from '@playcanvas/supersplat-viewer/settings';
import type { MigrationInputs } from '@playcanvas/supersplat-viewer/settings';

import { listFiles, readText } from './folder';
import { createProject } from './project';
import type { OpenScene } from './project';

// v1 and v2 settings name no assets: the page that showed them passed the splat, skybox and
// collision urls. They're found in the folder, in this order of preference, and migration writes
// them into the v3 document, where they're explicit from then on
const CONTENT_NAMES = [
    (n: string) => n === 'lod-meta.json',
    (n: string) => n.endsWith('.sog'),
    (n: string) => n === 'meta.json',
    (n: string) => n.endsWith('.ply'),
    (n: string) => n.endsWith('.spz'),
    (n: string) => n.endsWith('.lcc2'),
    (n: string) => n.endsWith('.gsaf')
];
const SKYBOX_NAMES = ['skybox.webp', 'skybox.jpg', 'skybox.png'];
const COLLISION_NAMES = [(n: string) => n.endsWith('.voxel.json'), (n: string) => n.endsWith('.glb')];

// the splat, skybox and collision files a folder has, by name
const migrationInputs = (names: string[]): MigrationInputs => {
    const pick = (tests: ((n: string) => boolean)[]) => {
        for (const test of tests) {
            const found = names.filter(test).sort()[0];
            if (found) return found;
        }
        return undefined;
    };
    return {
        contentUrl: pick(CONTENT_NAMES),
        skyboxUrl: SKYBOX_NAMES.find((n) => names.includes(n)),
        collisionUrl: pick(COLLISION_NAMES)
    };
};

// copies a folder's contents into another, folders and all; returns the names copied at the top
const copyTree = async (from: FileSystemDirectoryHandle, to: FileSystemDirectoryHandle, skip: string[] = []) => {
    const copied: string[] = [];
    for await (const [name, entry] of from.entries()) {
        if (skip.includes(name)) continue;
        if (entry.kind === 'file') {
            const file = await (entry as FileSystemFileHandle).getFile();
            const writable = await (await to.getFileHandle(name, { create: true })).createWritable();
            await file.stream().pipeTo(writable);
        } else {
            await copyTree(entry as FileSystemDirectoryHandle, await to.getDirectoryHandle(name, { create: true }));
        }
        copied.push(name);
    }
    return copied;
};

/**
 * Makes a published scene into a new project. A v1 or v2 scene is migrated at once, and again
 * once the viewer has loaded the splat (`migrate`), with its bounds and a sequence's length: the
 * v2 viewer measured the bounds to place a camera and make up an animation when the settings had
 * none, and played an animated sequence on an animation of its own.
 *
 * @param scene - The published scene's folder: settings.json and the files it shows.
 * @param root - The new project's folder, opened for writing.
 * @returns The new project, unsaved.
 */
const importScene = async (scene: FileSystemDirectoryHandle, root: FileSystemDirectoryHandle): Promise<OpenScene> => {
    if (await scene.isSameEntry(root)) throw new Error('Choose a different folder for the project than the scene’s');
    const names = await listFiles(scene);
    if (!names.includes('settings.json')) throw new Error(`${scene.name} has no settings.json, so isn't a scene`);
    let json: unknown;
    try {
        json = JSON.parse(await readText(scene, 'settings.json'));
    } catch (err) {
        throw new Error(`${scene.name}/settings.json isn't JSON: ${(err as Error).message}`);
    }
    const inputs = migrationInputs(names);
    const version = (json as { version?: unknown }).version;
    const migrated = version !== 3;
    const document = importSettings(json, inputs);

    const project = await createProject(root);
    const created = await copyTree(scene, project.source.handle, ['settings.json']);
    return {
        ...project,
        document,
        created,
        migrate: migrated ? (loaded) => importSettings(json, { ...inputs, ...loaded }) : undefined
    };
};

export { importScene };
