import { importSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, MigrationInputs } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';

import type { StudioFile } from './project';

/**
 * Where a scene's files live, and how Studio saves it: a project (its folder, `root`, and the
 * build folder, `handle`, that holds settings.json), or a url, for development.
 */
type SceneSource =
    | { kind: 'folder'; name: string; handle: FileSystemDirectoryHandle; root: FileSystemDirectoryHandle; base: string }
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
    /** A project's studio.json as opened. */
    studio?: StudioFile;
    /**
     * Finishes the document once the viewer has loaded the splat, or returns null while it can't
     * yet. A v1 or v2 file is migrated again with the splat's bounds: the v2 viewer used them to
     * place a camera and make up an animation when the file had none, so with them the document
     * replays as v2 did. A new experience takes its start camera from the view.
     */
    complete?: (viewer: ViewerHandle) => ExperienceSettingsV3 | null;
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
export { opened, openUrl };
