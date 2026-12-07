import { importSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, MigrationInputs } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';

import { listFiles, readText, serveFolder } from './folder';

/** Where a scene's files live, and how Studio saves it. */
type SceneSource =
    | { kind: 'folder'; name: string; handle: FileSystemDirectoryHandle; base: string }
    | { kind: 'url'; name: string; base: string };

/** An open scene: its v3 document, where it came from, and the version it was saved in. */
type OpenScene = {
    source: SceneSource;
    document: ExperienceSettingsV3;
    /** The version of the settings file as loaded: 1 and 2 were migrated. */
    loadedVersion: number;
    /** A new experience, not yet saved. */
    unsaved?: boolean;
    /** A folder's settings.json as it was when opened, or null when it had none (a new experience). */
    original?: string | null;
    /** The files Studio put in the folder to open it, such as a new experience's splat. */
    created?: string[];
    /**
     * Finishes the document once the viewer has loaded the splat, or returns null while it can't
     * yet. A v1 or v2 file is migrated again with the splat's bounds: the v2 viewer used them to
     * place a camera and make up an animation when the file had none, so with them the document
     * replays as v2 did. A new experience takes its start camera from the view.
     */
    complete?: (viewer: ViewerHandle) => ExperienceSettingsV3 | null;
};

// v1 and v2 settings name no assets: the page that showed them passed the splat, skybox and
// collision urls. Studio finds them in the folder, in this order of preference, and migration
// writes them into the v3 document, where they are explicit from then on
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

/** The splat, skybox and collision files a folder has, by name. */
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

const versionOf = (json: unknown) => {
    const version = (json as { version?: unknown }).version;
    return typeof version === 'number' ? version : 1;
};

// the scene as opened, and for v1 and v2 the step that completes its migration
const opened = (source: SceneSource, json: unknown, inputs: MigrationInputs): OpenScene => {
    const loadedVersion = versionOf(json);
    return {
        source,
        document: importSettings(json, inputs),
        loadedVersion,
        complete:
            loadedVersion < 3
                ? (viewer) => {
                      const bounds = viewer.sceneBounds;
                      return bounds ? importSettings(json, { ...inputs, bounds }) : null;
                  }
                : undefined
    };
};

/**
 * Opens a scene folder: its `settings.json` (any version), migrated to v3 with the asset files
 * found beside it.
 *
 * @param handle - The folder.
 * @returns The open scene.
 */
const openFolder = async (handle: FileSystemDirectoryHandle): Promise<OpenScene> => {
    const names = await listFiles(handle);
    if (!names.includes('settings.json')) {
        throw new Error(`${handle.name} has no settings.json`);
    }
    const text = await readText(handle, 'settings.json');
    const base = await serveFolder(handle, 'settings.json');
    return {
        ...opened({ kind: 'folder', name: handle.name, handle, base }, JSON.parse(text), migrationInputs(names)),
        original: text
    };
};

/**
 * Opens a scene served over http, for development: `settings.json` at `base`. A served folder
 * can't be listed, so v1 and v2 settings take their splat from `content`.
 *
 * @param base - The folder's url, ending in a slash.
 * @param content - The splat's file name, for v1 and v2 settings.
 * @returns The open scene.
 */
const openUrl = async (base: string, content?: string): Promise<OpenScene> => {
    const url = new URL(base, location.href).href;
    const response = await fetch(new URL('settings.json', url));
    if (!response.ok) throw new Error(`${url}settings.json: ${response.status}`);
    const json = await response.json();
    const name = url.split('/').filter(Boolean).pop() ?? url;
    return opened({ kind: 'url', name, base: url }, json, { contentUrl: content });
};

export type { OpenScene, SceneSource };
export { migrationInputs, openFolder, openUrl };
