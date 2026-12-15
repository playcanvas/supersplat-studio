import type { GsplatAsset } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { useEffect } from 'react';

import type { Editor } from '../editor/editor';
import { importScene } from '../scene/import';
import { addSplat, makeIds } from '../scene/ops';
import type { Selection } from '../scene/ops';
import { createProject, openProject } from '../scene/project';
import type { OpenScene } from '../scene/project';
import type { RecentFolder } from '../scene/recent';
import { copyIn } from '../scene/splat-files';
import type { DocumentStore } from '../scene/store';

type DevState = {
    open: (scene: OpenScene) => void;
    store: DocumentStore;
    viewer: ViewerHandle | null;
    editor: Editor | null;
    recent: RecentFolder[];
    selection: Selection;
    select: (selection: Selection) => void;
    play: (playing: boolean) => void;
    /** The timeline's playhead. */
    time: () => number;
};

/**
 * In development, hooks on `window` for driving Studio without the pickers, as the browser checks
 * do (with folders in the origin's private file system): open, start or import a project, make one
 * with a splat, and read the document, viewer, editor, store, selection, recent list and playhead.
 *
 * @param state - What the hooks reach.
 */
const useDevHooks = ({ open, store, viewer, editor, recent, selection, select, play, time }: DevState) => {
    useEffect(() => {
        if (!import.meta.env.DEV) return;
        const hooks = window as unknown as Record<string, unknown>;
        hooks.studioOpenFolder = async (handle: FileSystemDirectoryHandle) => open(await openProject(handle));
        hooks.studioNew = async (handle: FileSystemDirectoryHandle) => open(await createProject(handle));
        hooks.studioImport = async (scene: FileSystemDirectoryHandle, root: FileSystemDirectoryHandle) =>
            open(await importScene(scene, root));
        // a new project in a folder, with a file at its top copied into build/ on a node
        hooks.studioMakeExperience = async (handle: FileSystemDirectoryHandle, asset: GsplatAsset) => {
            const scene = await createProject(handle);
            const url = await copyIn(scene.source.handle, await handle.getFileHandle(asset.url));
            const document = addSplat({ doc: scene.document, ids: makeIds(scene.document) }, { ...asset, url }).scene
                .doc;
            open({ ...scene, document, created: [url] });
        };
        hooks.studioDocument = () => store.scene?.doc ?? null;
        hooks.studioViewer = () => viewer;
        hooks.studioEditor = () => editor;
        hooks.studioStore = () => store;
        hooks.studioSelect = select;
        hooks.studioSelection = () => selection;
        hooks.studioRecent = () => recent;
        hooks.studioPlay = play;
        hooks.studioTime = time;
    }, [open, store, viewer, editor, recent, selection, select, play, time]);
};

export { useDevHooks };
