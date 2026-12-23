import { getEditorScene, getSplatSequence, getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import { ANNOTATION_LIMITS } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { Mat4 } from 'playcanvas';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { ACCEPTED, queue } from '../convert/queue';
import type { SavedJob } from '../convert/streamed-sog/job-persistence';
import { SHOW_ALL } from '../editor/editor';
import type { AnnotationPlace, Editor, EditorTarget, Picked, PlaceTarget, Shown, Tool, ViewportEdit } from '../editor/editor';
import { componentItems, newItems } from '../panels/add-menus';
import type { Adders } from '../panels/add-menus';
import { ConvertScreen } from '../panels/convert-screen';
import { EditToolbar, ProjectStatus } from '../panels/editing-bars';
import { EventsPanel } from '../panels/events-panel';
import { Inspector, SCENE_PANELS } from '../panels/inspector';
import type { SceneTab } from '../panels/inspector';
import { LogPanel } from '../panels/log-panel';
import { Outliner } from '../panels/outliner';
import { CloseDialog, DiscardDialog, ImportDialog } from '../panels/project-dialogs';
import { ReopenPage, StartPage } from '../panels/start-page';
import { TimelinePanel } from '../panels/timeline-panel';
import { addIdle, addSequence, deleteAnimation, removeTrack } from '../scene/anim-ops';
import { isAudio } from '../scene/audio-files';
import { withCameraPose } from '../scene/camera-pose';
import { startingSettings } from '../scene/collision';
import { isCollision } from '../scene/collision-files';
import { isMesh } from '../scene/mesh-files';
import type { CollisionFile } from '../scene/collision-files';
import { setIn } from '../scene/edit';
import { importScene } from '../scene/import';
import { elementLabel } from '../scene/names';
import {
    addAnnotation,
    addCamera,
    addCameraNode,
    addLookAt,
    addNode,
    addShape,
    addSound,
    addMesh,
    setCollision,
    setSkybox,
    addBoxVolume,
    addVolume,
    parents,
    deleteElement,
    deleteNode,
    indexOf,
    moveElement,
    moveNode,
    shapeOn,
    volumeLabel
} from '../scene/ops';
import type { Placement, Scene, Selection } from '../scene/ops';
import { createProject, isProject, openProject } from '../scene/project';
import type { OpenScene } from '../scene/project';
import { addRecent, listRecent, removeRecent, requestAccess } from '../scene/recent';
import type { RecentFolder } from '../scene/recent';
import { isSkybox } from '../scene/skybox-files';
import { useDocumentStore } from '../scene/store';
import { nearAngles, worldMatrix } from '../scene/transform';
import { withSize } from '../scene/volume';
import { Button, ClipboardBatch, Icon, Menu, MenuBar, Resizable, Toolbar, ToolbarPanelButton, Tooltips } from '../ui-kit';
import { ViewerView } from '../viewer-view';

import { parseRoute, showRoute } from './route';
import type { Route } from './route';
import { useDevHooks } from './use-dev-hooks';
import { useFileDrop } from './use-file-drop';
import { useKeying } from './use-keying';
import { useLog } from './use-log';
import { useProject } from './use-project';
import type { Session } from './use-project';
import { useShortcuts } from './use-shortcuts';

// a panel docked under the workspace, sized by its top edge
const DOCK = { edge: 'top', defaultSize: 240, min: 120, max: 720 } as const;

/**
 * Studio: the start page, Convert, and an open project being edited or played, each with its url.
 *
 * @returns The app.
 */
const App = () => {
    const store = useDocumentStore();
    const { scene, edit, amend, undo, redo } = store;
    const doc = scene?.doc ?? null;
    // the scene now, for work that finishes after an await
    const sceneRef = useRef(scene);
    useEffect(() => {
        sceneRef.current = scene;
    }, [scene]);

    const [selection, setSelection] = useState<Selection>({ kind: 'scene' });
    const [tab, setTab] = useState<SceneTab>('look');
    // the look the Look tab opens on, when a camera's New look asked for it
    const [shownLook, setShownLook] = useState<number | null>(null);
    // the look the Look tab edits while it's open, which the view shows; null for the camera's
    const [editingLook, setEditingLook] = useState<number | null>(null);
    const [viewer, setViewer] = useState<ViewerHandle | null>(null);
    const [editor, setEditor] = useState<Editor | null>(null);
    // playing the experience, rather than editing it
    const [playing, setPlaying] = useState(false);
    // none until the user picks one
    const [tool, setTool] = useState<Tool | null>(null);
    // a tool chosen again is put down
    const toggleTool = useCallback((next: Tool) => setTool((was) => (was === next ? null : next)), []);
    const putDownTool = useCallback(() => setTool(null), []);
    // what the view shows, by kind
    const [shown, setShown] = useState<Shown>(SHOW_ALL);
    const [preview, setPreview] = useState(false);
    // a new annotation to put down, while armed
    const [placingAnnotation, setPlacingAnnotation] = useState<AnnotationPlace | null>(null);
    // a volume, or a shape's node, just added (by id), whose Place joins the step that added it
    const justAdded = useRef<string | null>(null);
    // the bottom dock's tab: the timeline, the events, the log, or closed
    const [dock, setDock] = useState<'timeline' | 'events' | 'log' | null>(null);
    const timeline = dock === 'timeline';
    // splat sequences just added (by element id), waiting to load to get their animation
    const awaitingSequences = useRef(new Set<string>());
    // counts splats landing, so what's read from them is read again
    const [landed, setLanded] = useState(0);
    // the Scene Manager row, or an inspector's component, being dragged, which the timeline may take
    const [draggingRow, setDraggingRow] = useState<Selection | null>(null);
    // the animation the timeline shows, by id; null for the one the experience shows first
    const [timelineAnimation, setTimelineAnimation] = useState<string | null>(null);
    const toggleTimeline = useCallback(() => setDock((open) => (open === 'timeline' ? null : 'timeline')), []);
    const toggleEvents = useCallback(() => setDock((open) => (open === 'events' ? null : 'events')), []);
    // what Studio says, kept in the log; the latest unread shows until it's read
    const log = useLog();
    const { say: setMessage, read: readLog } = log;
    // opening or closing the log reads what it shows
    const toggleLog = useCallback(() => {
        readLog();
        setDock((open) => (open === 'log' ? null : 'log'));
    }, [readLog]);
    const notice = dock === 'log' ? null : (log.unread.at(-1) ?? null);
    // the generated collision's include volume being fitted, which the status bar says
    const [fitting, setFitting] = useState(false);
    const [recent, setRecent] = useState<RecentFolder[]>([]);
    // asking before closing a project with changes that can't be written, and where to go after
    const [closing, setClosing] = useState<Route | null>(null);
    // asking before Discard, with what it removes
    const [discarding, setDiscarding] = useState<{ name: string; bytes: number }[] | null>(null);
    // a published scene's folder, chosen to import, waiting for its project's folder
    const [importing, setImporting] = useState<FileSystemDirectoryHandle | null>(null);
    // the open project's id in the recent list, which its url names
    const [openedId, setOpenedId] = useState<string | null>(null);
    // an experience's page with nothing open (reloaded, or come back to): its folder, to reopen
    // with a click, as the browser asks for permission again
    const [reopenTarget, setReopenTarget] = useState<RecentFolder | null>(null);
    // converting files, the third place beside the start page and a project
    const [converting, setConverting] = useState(() => parseRoute(location.pathname).page === 'convert');
    const convertState = useSyncExternalStore(queue.subscribe, queue.getState);

    const fail = log.fail;
    // puts the url back to the page showing, for handlers set up before it's known
    const restoring = useRef<() => void>(() => undefined);
    // counts closings, so a url for a project already closed is never shown
    const closings = useRef(0);

    // selecting an animation shows it in the timeline too
    const choose = (next: Selection) => {
        setSelection(next);
        if (next.kind === 'animation') setTimelineAnimation(next.id);
    };

    // a structural edit: applied, or its reason for refusing shown
    const apply = (result: Scene | string, select?: Selection) => {
        if (typeof result === 'string') {
            setMessage(result);
            return;
        }
        store.apply(result);
        if (select) choose(select);
    };

    const project = useProject({
        store,
        fail,
        say: setMessage,
        // splats just added, with the last one's node selected so the gizmo is on it; sequences
        // among them get their animation once loaded
        onAdded: (next, node) => {
            const before = new Set(sceneRef.current?.ids.elements.splat ?? []);
            const splats = next.doc.elements?.splat ?? [];
            const sequences = (next.ids.elements.splat ?? []).filter(
                (id, i) => !before.has(id) && next.doc.assets.gsplat?.[splats[i].gsplat]?.format === 'gsaf'
            );
            for (const id of sequences) awaitingSequences.current.add(id);
            apply(next, { kind: 'node', id: node });
        }
    });
    const { opened, handover, error } = project;

    // The nodes hidden in the view, by id, in studio.json's view
    const { studio, updateView } = project;
    const hidden = useMemo<ReadonlySet<string>>(() => new Set(studio?.view.hidden ?? []), [studio]);
    const hiddenNodes = useMemo(
        () =>
            scene
                ? [...hidden]
                      .map((id) => scene.ids.nodes.indexOf(id))
                      .filter((i) => i >= 0)
                      .sort((a, b) => a - b)
                : [],
        [hidden, scene]
    );
    const onHide = useCallback(
        (id: string, hide: boolean) =>
            updateView(({ hidden: was = [], ...view }) => {
                const next = hide ? [...new Set([...was, id])] : was.filter((n) => n !== id);
                return next.length ? { ...view, hidden: next } : view;
            }),
        [updateView]
    );

    useEffect(() => {
        listRecent().then(setRecent, () => setRecent([]));
    }, []);

    // Opens a project, its session starting here or carrying on from the one that closed it to
    // build. Its page is its own url: a new history entry, or in place of the current one (coming
    // back from building)
    const { load } = project;
    const open = useCallback(
        (next: OpenScene, carried?: Session, replaceRoute = false) => {
            load(next, carried);
            setOpenedId(null);
            setReopenTarget(null);
            setPlaying(false);
            setSelection({ kind: 'scene' });
            setMessage(null);
            // the url is for the project still open, not one closed while the list was written
            const at = closings.current;
            addRecent(next.source.root).then(
                (list) => {
                    setRecent(list);
                    if (closings.current !== at) return;
                    setOpenedId(list[0].id);
                    showRoute({ page: 'experience', id: list[0].id, convert: false }, replaceRoute);
                },
                (err: Error) => console.warn('Studio could not remember the folder:', err)
            );
        },
        [load, setMessage]
    );

    // Back to no project: the viewport unmounts with its viewer, which is destroyed
    const closeProject = () => {
        closings.current++;
        project.unload();
        setClosing(null);
        setDiscarding(null);
        setViewer(null);
        setEditor(null);
        setSelection({ kind: 'scene' });
        setPlaying(false);
        setMessage(null);
    };

    // --- the start page ---

    const onOpenFolder = async () => {
        try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            open(await openProject(handle));
        } catch (err) {
            if ((err as Error).name !== 'AbortError') fail(err);
        }
    };

    // takes a folder off the recent list, leaving the folder as it is
    const onForgetRecent = async (folder: RecentFolder) => {
        try {
            setRecent(await removeRecent(folder.handle));
        } catch (err) {
            fail(err);
        }
    };

    const onOpenRecent = async (folder: RecentFolder) => {
        try {
            if (!(await requestAccess(folder.handle))) {
                setMessage(`Studio needs permission to open ${folder.name}`);
                return;
            }
            // a folder that's no longer a project leaves the list
            if (!(await isProject(folder.handle))) {
                await onForgetRecent(folder);
                setMessage(`${folder.name} isn't a Studio project, so it's off the recent list`);
                setReopenTarget(null);
                showRoute({ page: 'start' }, true);
                return;
            }
            open(await openProject(folder.handle));
        } catch (err) {
            // a folder that has gone leaves the list
            if ((err as Error).name === 'NotFoundError') {
                setRecent(await removeRecent(folder.handle));
                setMessage(`${folder.name} is no longer there`);
                setReopenTarget(null);
                showRoute({ page: 'start' }, true);
            } else {
                fail(err);
            }
        }
    };

    // A new experience is a project in a folder chosen: studio.json, and an empty document for its
    // build folder. A folder that holds a project already opens it instead
    const onNew = async () => {
        setMessage(null);
        try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            if (await isProject(handle)) {
                open(await openProject(handle));
                setMessage(`${handle.name} holds a project already, so it opened`);
            } else {
                open(await createProject(handle));
            }
        } catch (err) {
            if ((err as Error).name !== 'AbortError') fail(err);
        }
    };

    // Import: a published scene's folder first, then (from a click of its own, in a dialog) a
    // folder for the new project
    const onImport = async () => {
        setMessage(null);
        try {
            setImporting(await window.showDirectoryPicker({ mode: 'read' }));
        } catch (err) {
            if ((err as Error).name !== 'AbortError') fail(err);
        }
    };
    const onImportInto = async () => {
        const scene = importing;
        if (!scene) return;
        try {
            const root = await window.showDirectoryPicker({ mode: 'readwrite' });
            setImporting(null);
            open(await importScene(scene, root));
        } catch (err) {
            if ((err as Error).name !== 'AbortError') fail(err);
        }
    };

    // an unfinished conversion carries on in Convert, once its folder and source may be used again
    const onResumeConversion = async (saved: SavedJob) => {
        try {
            const folderOk = await requestAccess(saved.workingDir);
            const inputOk = !saved.input || (await saved.input.requestPermission({ mode: 'read' })) === 'granted';
            if (!folderOk || !inputOk) {
                setMessage(`Studio needs permission to carry on converting ${saved.snapshot.input.name}`);
                return;
            }
            setMessage(null);
            setConverting(true);
            showRoute({ page: 'convert' });
            void queue.resume(saved).catch(fail);
        } catch (err) {
            fail(err);
        }
    };


    // --- pages and the browser's back and forward ---

    // An experience's page with nothing open shows its folder, to reopen with a click: the browser
    // asks for permission again. A conversion that was under way for it is gone
    const showReopen = (id: string) => {
        showRoute({ page: 'experience', id, convert: false }, true);
        listRecent().then((list) => {
            const found = list.find((f) => f.id === id);
            if (found) {
                setReopenTarget(found);
            } else {
                setMessage("Studio doesn't remember that experience: open its folder again");
                showRoute({ page: 'start' }, true);
            }
        }, fail);
    };

    // A page entered from the start page, or once a project closes: its url, and what it shows
    const enter = (route: Route, replace = false) => {
        setReopenTarget(null);
        if (route.page === 'convert') {
            setConverting(true);
            showRoute(route, replace);
        } else if (route.page === 'experience') {
            showReopen(route.id);
        } else {
            showRoute(route, replace);
        }
    };

    // the page showing now, as a route
    const currentRoute = (): Route =>
        converting
            ? handover?.id
                ? { page: 'experience', id: handover.id, convert: true }
                : { page: 'convert' }
            : opened
              ? openedId
                  ? { page: 'experience', id: openedId, convert: false }
                  : { page: 'start' }
              : reopenTarget
                ? { page: 'experience', id: reopenTarget.id, convert: false }
                : { page: 'start' };

    // back to the page showing, after the browser's back or forward was refused
    const restoreRoute = () => showRoute(currentRoute());
    useEffect(() => {
        restoring.current = restoreRoute;
    });

    // Closing writes what's left and tidies build/, then goes to the page given
    const finishAndClose = async (to: Route) => {
        if (!(await project.finish())) return;
        closeProject();
        enter(to);
    };

    // Leaving the project for another page closes it, asking first when that loses changes
    const leave = (to: Route) => {
        if (error && project.dirty) setClosing(to);
        else void finishAndClose(to);
    };

    // The project back from building, with what was built
    const reopenProject = async () => {
        try {
            const back = await project.finishBuild();
            if (!back) return;
            setConverting(false);
            open(back.scene, back.session, true);
            setMessage(back.message);
        } catch (err) {
            fail(err);
        }
    };

    // The project reopens once every conversion it handed over has finished, failed or been
    // cancelled, checked as the queue changes; once only
    const reopening = useRef(false);
    const checkHandover = useRef<() => void>(() => undefined);
    useEffect(() => {
        checkHandover.current = () => {
            if (!handover || reopening.current) return;
            const state = queue.getState();
            const items = state.items.filter((item) => handover.ids.includes(item.id));
            if (state.running || !items.every((item) => ['done', 'failed', 'cancelled'].includes(item.status))) return;
            reopening.current = true;
            void reopenProject().finally(() => {
                reopening.current = false;
            });
        };
    });
    useEffect(() => queue.subscribe(() => checkHandover.current()), []);

    // The browser's back and forward go to the page in the url: a project leaves as Close does,
    // asking first when that loses changes. A conversion running, or a dialog up, keeps the page
    const popping = useRef<(route: Route) => void>(() => undefined);
    useEffect(() => {
        popping.current = (route) => {
            if (closing || discarding) {
                restoreRoute();
            } else if (converting) {
                if (convertState.running) {
                    setMessage('Pause or cancel the conversion first');
                    restoreRoute();
                } else if (handover) {
                    // back to the project it was converting for, with what finished
                    void reopenProject();
                } else {
                    setConverting(false);
                    enter(route);
                }
            } else if (opened) {
                if (route.page !== 'experience' || route.id !== openedId || route.convert) leave(route);
            } else {
                enter(route);
            }
        };
    });
    useEffect(() => {
        const onPop = () => popping.current(parseRoute(location.pathname));
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    // the page in the url when Studio loads (Convert shows from the start)
    useEffect(() => {
        const route = parseRoute(location.pathname);
        if (route.page === 'experience') showReopen(route.id);
        else showRoute(route, true);
        // once, on load
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // --- project actions ---

    // Build hands the project's splats to Convert, which needs the whole machine: the project
    // closes, and reopens once they're built
    const onBuild = async () => {
        try {
            const started = await project.startBuild(openedId);
            if (!started) return;
            closeProject();
            setConverting(true);
            if (openedId) showRoute({ page: 'experience', id: openedId, convert: true });
            void queue.start().catch(fail);
            setMessage(started.message);
        } catch (err) {
            fail(err);
        }
    };

    // Discard asks first, naming the files it removes
    const onDiscard = async () => {
        try {
            const files = await project.discardList();
            if (files) setDiscarding(files);
        } catch (err) {
            fail(err);
        }
    };

    // the project closes at once; it reopens as it was, or a new one goes to the start page
    const discard = async () => {
        const name = opened?.source.name;
        const restoring = project.discard();
        closeProject();
        try {
            const reopened = await restoring;
            if (reopened) open(reopened);
            else enter({ page: 'start' });
            setMessage(`Discarded the changes to ${name}`);
        } catch (err) {
            fail(err);
        }
    };

    // the close and discard dialogs cancelled, as by Escape
    const cancelDialog = useCallback(() => {
        setClosing(null);
        setDiscarding(null);
        restoring.current();
    }, []);
    // How the editing view moves, as the viewer has it: V and the toolbar switch it, and the
    // movement keys in orbit switch to fly
    const [cameraMode, setCameraMode] = useState<'orbit' | 'fly'>('orbit');
    useEffect(() => {
        if (!viewer) return;
        const read = () => setCameraMode(viewer.state.cameraMode === 'fly' ? 'fly' : 'orbit');
        read();
        const handle = viewer.events.on('cameraMode:changed', read);
        return () => handle.off();
    }, [viewer]);
    const chooseCameraMode = useCallback((mode: 'orbit' | 'fly') => editor?.setCameraMode(mode), [editor]);
    const toggleCameraMode = useCallback(
        () => chooseCameraMode(cameraMode === 'orbit' ? 'fly' : 'orbit'),
        [chooseCameraMode, cameraMode]
    );

    // a splat selected in the outliner, which F frames (the viewport has no gizmo on it)
    const selectedSplat =
        scene && selection.kind === 'element' && selection.type === 'splat' ? indexOf(scene.ids, selection) : -1;
    useShortcuts({
        dialog: !!closing || !!discarding,
        onCancelDialog: cancelDialog,
        editing: !playing,
        editor,
        splat: selectedSplat >= 0 ? selectedSplat : null,
        undo,
        redo,
        tool,
        toggleTool,
        putDownTool,
        toggleCameraMode,
        toggleTimeline,
        togglePreview: () => setPreview((on) => !on)
    });

    // Sounds from files copied into the project, each on a node of its own or on a node, the last
    // selected, as one step
    const addSounds = (
        files: { url: string; name: string }[],
        distance: number,
        place: { parent: number; position: [number, number, number] } | { node: number }
    ) => {
        let next = sceneRef.current;
        let id: string | null = null;
        for (const file of files) {
            if (!next) return;
            const added = addSound(next, file, distance, place);
            next = added.scene;
            id = added.id;
        }
        if (next && id) apply(next, { kind: 'element', type: 'sound', id });
    };

    // Meshes from files copied into the project, each on a node of its own or on a node, the last
    // selected, as one step
    const addMeshes = (
        files: { url: string; name: string }[],
        place: { parent: number; position: [number, number, number] } | { node: number }
    ) => {
        let next = sceneRef.current;
        let id: string | null = null;
        for (const file of files) {
            if (!next) return;
            const added = addMesh(next, file, place);
            next = added.scene;
            id = added.id;
        }
        if (next && id) apply(next, { kind: 'element', type: 'mesh', id });
    };

    // The scene's skybox showing an image in the project
    const pointSkybox = (url: string | null) => {
        const current = sceneRef.current;
        if (url && current) apply(setSkybox(current, url));
    };

    // The scene's collision pointed at a file in the project, or added at a placement, and selected
    const pointCollision = (file: CollisionFile | null, place: Placement = { parent: -1 }) => {
        const current = sceneRef.current;
        if (!file || !current) return;
        const added = setCollision(current, file, place);
        apply(added.scene, { kind: 'element', type: 'collision', id: added.id });
    };

    // The scene's collision generated from the splats, added at a placement or switched to from a
    // file, and selected. Its settings start from the splats that don't move and the start camera;
    // its include volume, under its node, is fitted to them first (a while, so it says so), then the
    // collision and the volume are one step
    const generateCollision = async (place: Placement = { parent: -1 }) => {
        const now = sceneRef.current;
        if (!now) return;
        const { doc, ids } = now;
        const parent = parents(doc);
        const current = doc.elements?.collision?.[0];
        const node = current ? current.node : 'node' in place ? place.node : place.parent;
        const space = node >= 0 ? worldMatrix(doc, node, parent) : new Mat4();
        const { settings, fitSeed } = startingSettings(doc, space);
        const splatIds = settings.splats.map((i) => ids.elements.splat[i]);
        setFitting(true);
        const [url, box] = await Promise.all([
            project.freeCollisionUrl(),
            project.fitCollision(settings.splats, space, fitSeed).catch((err: Error) => {
                fail(err);
                return null;
            })
        ]);
        setFitting(false);
        const later = sceneRef.current;
        if (!later) return;
        const pointed = setCollision(later, { kind: 'voxel', url }, place);
        let next: Scene = pointed.scene;
        let include: string | undefined;
        if (box) {
            const added = addBoxVolume(next, next.doc.elements!.collision![0].node, 'Include', box);
            next = added.scene;
            include = added.id;
        }
        project.setCollisionBuild({
            url,
            settings: { scene: settings.scene, seed: settings.seed, splats: splatIds, ...(include ? { include } : {}) },
            built: null
        });
        apply(next, { kind: 'element', type: 'collision', id: pointed.id });
    };

    // A file collision switched back to generated: to its record's settings, kept from before, or new ones
    const toGenerated = () => {
        const record = project.studio?.builds.collision;
        if (record) pointCollision({ kind: 'voxel', url: record.url });
        else void generateCollision();
    };

    // The generated collision's seed moved to where the view is, in its node's space
    const seedAtView = () => {
        const node = sceneRef.current?.doc.elements?.collision?.[0]?.node;
        if (!viewer || node === undefined) return;
        const { position } = getViewPose(viewer, node);
        project.updateCollision({ seed: position.map((v) => Math.round(v * 1000) / 1000) as [number, number, number] });
    };

    // Splat, audio, mesh, collision and skybox files dropped on the window go to the project, or splats to Convert, which keeps their
    // handles so a streamed SOG can resume after a reload. While they're dragged over it, a hint
    // says what a drop will do, or why it can't
    const dropRefusal = converting
        ? null
        : !opened
          ? 'Open a project to add files to it'
          : playing
            ? 'Stop playing to add files'
            : project.proxying
              ? 'Wait for the proxy to be made'
              : null;
    const dragging = useFileDrop(
        dropRefusal,
        (files) => {
            if (!converting) {
                // audio becomes sounds and a .glb meshes, where the view looks; a voxel pair, the
                // collision (a .glb is collision from + only); an image, the skybox (the last, as a
                // scene shows one); the rest, splats
                const audio = files.filter(({ file }) => isAudio(file.name));
                const meshes = files.filter(({ file }) => isMesh(file.name));
                const collision = files.filter(({ file }) => isCollision(file.name) && !isMesh(file.name));
                const sky = files.filter(({ file }) => isSkybox(file.name));
                const rest = files.filter(
                    (f) => !audio.includes(f) && !meshes.includes(f) && !collision.includes(f) && !sky.includes(f)
                );
                if (collision.length) void project.copyCollision(collision.map((f) => f.file)).then((f) => pointCollision(f));
                if (sky.length) void project.copySkybox(sky[sky.length - 1].file).then(pointSkybox);
                if (audio.length && editor) {
                    const { position, radius } = editor.focusIn(-1);
                    void project
                        .copyFiles(audio.map((f) => f.handle ?? f.file))
                        .then((copied) => addSounds(copied, radius, { parent: -1, position }));
                }
                if (meshes.length && editor) {
                    const { position } = editor.focusIn(-1);
                    void project
                        .copyFiles(meshes.map((f) => f.handle ?? f.file))
                        .then((copied) => addMeshes(copied, { parent: -1, position }));
                }
                if (rest.length) void project.addFiles(rest);
                return;
            }
            const { skipped } = queue.add(files);
            if (skipped.length) setMessage(`Studio can't convert ${skipped.join(', ')}: only ${ACCEPTED} files`);
        },
        setMessage
    );

    // --- editing ---

    // the selection, resolved to an index; an entry gone (deleted, or undone away) selects the scene
    const index = scene ? indexOf(scene.ids, selection) : -1;
    const current: Selection = index >= 0 ? selection : { kind: 'scene' };
    // the effects that play while editing: every one in Preview, else the selected effect, or the
    // selected volume's (a shape's node selects its volume)
    const playingEffects = ((): number[] | null => {
        if (preview) return null;
        const elements = scene?.doc.elements;
        if (current.kind === 'element' && current.type === 'effect') return [index];
        const volume =
            current.kind === 'element' && current.type === 'volume'
                ? index
                : current.kind === 'node'
                  ? (elements?.volume ?? []).findIndex(
                        (v) => v.node === index || v.shapes.some((shape) => shape.node === index)
                    )
                  : -1;
        return (elements?.effect ?? []).flatMap((effect, i) => (effect.volume === volume ? [i] : []));
    })();
    // keying while the timeline previews its animation; the viewport reads it after a drag
    const keying = useKeying({
        scene,
        open: !!opened && !!scene && !playing && timeline,
        animation: timelineAnimation,
        apply,
        amend
    });
    const keyingRef = useRef(keying);
    useEffect(() => {
        keyingRef.current = keying;
    });
    useDevHooks({
        open,
        store,
        viewer,
        editor,
        recent,
        selection,
        select: setSelection,
        play: setPlaying,
        time: keying.time.get
    });
    // whether the scene has loaded, followed as the viewer reports it
    const subscribeLoaded = useCallback(
        (notify: () => void) => {
            const handle = viewer?.events.on('loaded:changed', notify);
            return () => handle?.off();
        },
        [viewer]
    );
    const loaded = useSyncExternalStore(subscribeLoaded, () => !!viewer?.state.loaded);

    // A scene's first splat gives it a start camera: once loaded, the editor frames it, and the
    // camera takes that view, on the splat's node. A new experience also gets the idle animation
    // every v2 scene without one had, an automatic path from there. It joins the step that added
    // the splat, so the document is only briefly without them, and undo takes them back
    const awaitingStart = !project.migrating && !!doc?.elements?.splat?.length && doc.start?.camera === undefined;
    // an experience with no splats yet, whose viewer has nothing to load
    const emptyScene = !!opened && !!doc && !doc.elements?.splat?.length;
    useEffect(() => {
        const now = sceneRef.current;
        if (!awaitingStart || !loaded || !viewer || !editor || !viewer.sceneBounds || !now) return;
        // on a top-level node of its own, at the view, named by it
        const added = addCameraNode(now, -1, getViewPose(viewer)).scene;
        const node = added.doc.elements!.camera![added.doc.elements!.camera!.length - 1].node;
        const nodes = added.doc.nodes.slice();
        nodes[node] = { ...nodes[node], name: 'Start' };
        const started = { ...added, doc: { ...added.doc, nodes } };
        const camera = started.doc.elements!.camera!.length - 1;
        amend(started.doc.animations?.length ? started : addIdle(started, camera));
    }, [awaitingStart, loaded, viewer, editor, amend]);

    // The document turning invalid, as the status bar says it (not while the splat loads), logged
    // once for each reason, so the reason is kept after it's put right
    const invalid = error && !awaitingStart && !project.migrating ? error : null;
    useEffect(() => {
        if (invalid) fail(new Error(`Invalid, not saved: ${invalid}`));
    }, [invalid, fail]);

    // An imported v1 or v2 scene finishes migrating once the splat has loaded, with its bounds and
    // an animated sequence's length, played on an animation of its own as the v2 viewer did
    const { migrating, completeMigration } = project;
    useEffect(() => {
        if (migrating && loaded && viewer?.sceneBounds) {
            completeMigration({ bounds: viewer.sceneBounds, gsafDuration: getSplatSequence(viewer, 0)?.duration });
        }
    }, [migrating, loaded, viewer, completeMigration]);

    // Splats still loading are watched until each lands (every 250ms, only while one is), so what
    // is read from them, such as their sequences, is read again: after an add, an undo or a redo
    const splats = doc?.elements?.splat;
    useEffect(() => {
        if (!viewer || !splats?.length) return;
        const { splatEntity } = getEditorScene(viewer);
        const count = () => splats.reduce((n, _, i) => n + (splatEntity(i) ? 1 : 0), 0);
        let seen = -1;
        const id = setInterval(() => {
            const now = count();
            if (now === seen) return;
            seen = now;
            setLanded((n) => n + 1);
            if (now === splats.length) clearInterval(id);
        }, 250);
        return () => clearInterval(id);
    }, [viewer, splats]);

    // A splat sequence added to the scene plays on an animation of its own, as an imported one
    // does, made once it has loaded and its length is known. It joins the step that added the
    // splat, so undo takes both back; one with a single frame gets none
    useEffect(() => {
        let now = sceneRef.current;
        const awaiting = awaitingSequences.current;
        if (!awaiting.size || !viewer || !now) return;
        for (const element of [...awaiting]) {
            const index = now.ids.elements.splat?.indexOf(element) ?? -1;
            if (index >= 0 && !getEditorScene(viewer).splatEntity(index)) continue;
            const sequence = index >= 0 ? getSplatSequence(viewer, index) : null;
            if (sequence) now = addSequence(now, index, sequence);
            awaiting.delete(element);
        }
        if (now !== sceneRef.current) amend(now);
    }, [viewer, amend, landed]);

    // each splat's animated sequence, once loaded, which the timeline lays its clips out against
    const sequences = useMemo(
        () => (viewer ? (splats ?? []).map((_, i) => getSplatSequence(viewer, i)) : []),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- read again as splats land
        [viewer, splats, landed]
    );

    // a component dragged from the inspector, which a node in the Scene Manager takes
    const draggedComponent = useMemo(() => {
        if (!scene || draggingRow?.kind !== 'element') return null;
        const i = indexOf(scene.ids, draggingRow);
        return i >= 0 ? { type: draggingRow.type, index: i } : null;
    }, [scene, draggingRow]);

    // a splat sequence dragged from its header in the inspector, which the timeline places as a clip
    const draggedSplat =
        scene && draggingRow?.kind === 'element' && draggingRow.type === 'splat' ? indexOf(scene.ids, draggingRow) : -1;
    const draggedSequence = draggedSplat >= 0 ? sequences[draggedSplat] : null;
    const draggedName = doc ? elementLabel(doc, 'splat', draggedSplat) : `Splat ${draggedSplat}`;
    const incoming = useMemo(
        () => (draggedSequence ? { splat: draggedSplat, sequence: draggedSequence, label: draggedName } : null),
        [draggedSplat, draggedSequence, draggedName]
    );

    // What the selection is to the viewport and the timeline, however it was chosen: the Scene
    // Manager selects nodes, the viewport and the inspector elements, and both mean the same
    // thing. A node holding a camera is its camera, one holding a volume its volume; any other
    // element is its node. A camera is posed and keyed as a camera, whichever way it's selected.
    // A track is what it animates, so its object stays in hand to move and key
    const lists = doc?.elements as Record<string, { node?: number }[]> | undefined;
    const trackTarget =
        current.kind === 'track'
            ? doc?.animations?.find((_, a) => scene?.ids.animations[a].id === current.animation)?.tracks[index]?.target
            : undefined;
    const [trackType, trackIndex] = trackTarget ? (Object.entries(trackTarget)[0] as [string, number]) : [];
    const selectedNode =
        current.kind === 'node'
            ? index
            : current.kind === 'element' && current.type !== 'effect'
              ? lists?.[current.type]?.[index]?.node
              : trackType === 'node'
                ? trackIndex
                : trackType && trackType !== 'effect' && trackType !== 'setting'
                  ? lists?.[trackType]?.[trackIndex!]?.node
                  : undefined;
    const targetKind: EditorTarget['kind'] | null =
        current.kind === 'element' && (current.type === 'camera' || current.type === 'volume')
            ? current.type
            : selectedNode === undefined
              ? null
              : doc?.elements?.camera?.some((c) => c.node === selectedNode)
                ? 'camera'
                : doc?.elements?.volume?.some((v) => v.node === selectedNode)
                  ? 'volume'
                  : 'node';
    const targetIndex =
        current.kind === 'element' && (current.type === 'camera' || current.type === 'volume')
            ? index
            : targetKind === 'camera'
              ? (doc?.elements?.camera?.findIndex((c) => c.node === selectedNode) ?? -1)
              : targetKind === 'volume'
                ? (doc?.elements?.volume?.findIndex((v) => v.node === selectedNode) ?? -1)
                : (selectedNode ?? -1);
    const target = useMemo<EditorTarget | null>(
        () => (targetKind ? { kind: targetKind, index: targetIndex } : null),
        [targetKind, targetIndex]
    );

    // what Add Key keys: a camera's pose, or else the selection's node's transform (a volume's,
    // a splat's)
    const keyTarget: EditorTarget | null =
        target?.kind === 'camera'
            ? target
            : target?.kind === 'volume'
              ? { kind: 'node', index: doc!.elements!.volume![target.index].node }
              : target;
    // the annotation selected, or its node, whose panel shows by its hotspot while editing
    const annotationIndex =
        current.kind === 'element' && current.type === 'annotation'
            ? index
            : current.kind === 'node'
              ? (doc?.elements?.annotation?.findIndex((a) => a.node === index) ?? -1)
              : -1;
    const selectedAnnotation = annotationIndex >= 0 ? annotationIndex : null;

    // a camera, sound or node clicked in the viewport, or nothing (the scene)
    const onViewportSelect = useCallback(
        (picked: Picked | null) => {
            if (!picked) {
                setSelection({ kind: 'scene' });
                return;
            }
            const id =
                picked.kind === 'node'
                    ? scene?.ids.nodes[picked.index]
                    : scene?.ids.elements[picked.kind]?.[picked.index];
            if (!id) return;
            setSelection(picked.kind === 'node' ? { kind: 'node', id } : { kind: 'element', type: picked.kind, id });
        },
        [scene]
    );

    // a move or turn in the viewport, as one edit
    const onViewportCommit = useCallback(
        (change: ViewportEdit) => {
            if (!doc) return;
            if (change.kind === 'volume') {
                const volume = doc.elements?.volume?.[change.index];
                if (!scene || !volume) return;
                // its size, and its node's place when that moved
                let next = setIn(scene.doc, ['elements', 'volume', change.index], change.volume);
                if (change.position) {
                    next = setIn(next, ['nodes', volume.node, 'transform', 'position'], change.position);
                }
                // placing a volume just added joins the step that added it
                const added = change.placed && justAdded.current === scene.ids.elements.volume?.[change.index];
                if (added) amend({ ...scene, doc: next });
                else store.apply({ ...scene, doc: next });
            } else if (change.kind === 'shape') {
                const shape = doc.elements?.volume?.[change.volume]?.shapes[change.shape];
                if (!scene || !shape) return;
                // its size, and its node's place when a box face or Place moved it
                const path = ['elements', 'volume', change.volume, 'shapes', change.shape];
                let next = setIn(scene.doc, path, withSize(shape, change.size));
                if (change.position) {
                    next = setIn(next, ['nodes', shape.node, 'transform', 'position'], change.position);
                }
                // placing a shape just added joins the step that added it
                const added = change.placed && justAdded.current === scene.ids.nodes[shape.node];
                if (added) amend({ ...scene, doc: next });
                else store.apply({ ...scene, doc: next });
            } else if (change.kind === 'sound') {
                edit(['elements', 'sound', change.index, 'distance'], change.distance);
            } else if (change.kind === 'annotation-placed') {
                if (!scene) return;
                const added = addAnnotation(scene, change.parent, change.position, change.view);
                store.apply(added.scene);
                setSelection({ kind: 'element', type: 'annotation', id: added.id });
            } else if (change.kind === 'node' && change.previewed) {
                // a node shown at the animation's transform changes the animation
                const keying = keyingRef.current;
                keying.editTransform(change.index, keying.turnedFromShown(change.index, change.transform));
            } else if (change.kind === 'node') {
                // the gizmo's turn adds to the node's own, past 180° and round again
                const near = doc?.nodes[change.index]?.transform?.rotation ?? [0, 0, 0];
                const rotation = nearAngles(change.transform.rotation, near);
                edit(['nodes', change.index, 'transform'], { ...change.transform, rotation });
            } else if (change.previewed) {
                // a camera shown at the animation's pose changes the animation
                keyingRef.current.editPose(change.index, change.pose);
            } else if (scene) {
                // the camera's node moves and turns to the pose
                store.apply({ ...scene, doc: withCameraPose(scene.doc, change.index, change.pose) });
            }
        },
        [doc, scene, edit, amend, store]
    );

    // Place armed or ended: once it ends, a later Place is a step of its own
    const onPlacing = useCallback((placed: PlaceTarget | null) => {
        if (placed === null) justAdded.current = null;
    }, []);

    // A camera key's frustum clicked in the view: the timeline opens on its animation, at the key,
    // once it shows that animation
    const seekTo = useRef<{ id: string; time: number } | null>(null);
    const onSeek = useCallback(
        (animation: number, time: number) => {
            const id = scene?.ids.animations[animation]?.id;
            if (!id) return;
            seekTo.current = { id, time };
            setTimelineAnimation(id);
            setDock('timeline');
        },
        [scene]
    );
    useEffect(() => {
        const seek = seekTo.current;
        if (!seek || !timeline || timelineAnimation !== seek.id) return;
        seekTo.current = null;
        // a frame on, after the timeline starts its animation over from 0
        const { time } = keying;
        requestAnimationFrame(() => time.set(seek.time));
    });

    // a hotspot clicked while editing selects its annotation
    const onSelectAnnotation = useCallback(
        (annotation: number) => {
            const id = scene?.ids.elements.annotation?.[annotation];
            if (id) setSelection({ kind: 'element', type: 'annotation', id });
        },
        [scene]
    );

    const onViewer = useCallback((next: ViewerHandle | null, nextEditor: Editor | null) => {
        setViewer(next);
        setEditor(nextEditor);
    }, []);

    // the selected node or element, removed, as from the Edit menu
    const deleteSelected = () => {
        if (!scene) return;
        if (current.kind === 'node') apply(deleteNode(scene, index), { kind: 'scene' });
        else if (current.kind === 'element') apply(deleteElement(scene, current.type, index), { kind: 'scene' });
        else if (current.kind === 'animation') apply(deleteAnimation(scene, index), { kind: 'scene' });
        else if (current.kind === 'track') {
            const animation = indexOf(scene.ids, { kind: 'animation', id: current.animation });
            apply(removeTrack(scene, animation, index), { kind: 'animation', id: current.animation });
        }
    };

    // What the add menus do, each selecting what it added: new nodes under a parent, components
    // on a node. Cameras and volumes wait for the scene to load; a volume shows where the view looks
    const adders = (scene: Scene): Adders => ({
        node: (parent) => {
            const added = addNode(scene, parent);
            apply(added.scene, { kind: 'node', id: added.id });
        },
        camera:
            loaded && viewer
                ? (parent) => {
                      // the new node sits at its parent's origin, so the pose in the parent's space is in its
                      const pose = getViewPose(viewer, parent >= 0 ? parent : undefined);
                      const added = addCameraNode(scene, parent, pose);
                      apply(added.scene, { kind: 'element', type: 'camera', id: added.id });
                  }
                : undefined,
        volume:
            loaded && editor
                ? (parent, shape) => {
                      const { position, radius } = editor.focusIn(parent);
                      const added = addVolume(scene, shape, radius, { parent, position });
                      // placed with the Place tool at once, joining the step that added it
                      justAdded.current = added.id;
                      setTool('place');
                      apply(added.scene, { kind: 'element', type: 'volume', id: added.id });
                  }
                : undefined,
        annotation:
            loaded && editor && (scene.doc.elements?.annotation?.length ?? 0) < ANNOTATION_LIMITS.maxCount
                ? (parent) => {
                      // put down where clicked, then the Place tool on it
                      setTool('place');
                      editor.placeAnnotation({ parent });
                  }
                : undefined,
        shape: (volume, shape) => {
            const added = addShape(scene, volume, shape);
            if (typeof added === 'string') {
                apply(added);
                return;
            }
            // placed with the Place tool at once, joining the step that added it
            justAdded.current = added.id;
            setTool('place');
            apply(added.scene, { kind: 'node', id: added.id });
        },
        splat: (place) => void project.pickAndAdd(place),
        sound: editor
            ? (parent) => {
                  // where the view looks, heard as far as the view takes in there
                  const { position, radius } = editor.focusIn(parent);
                  void project.pickAudioFiles().then((files) => addSounds(files, radius, { parent, position }));
              }
            : undefined,
        soundOn: editor
            ? (node) => {
                  const { radius } = editor.focusIn(node);
                  void project.pickAudioFiles().then((files) => addSounds(files, radius, { node }));
              }
            : undefined,
        mesh: editor
            ? (parent) => {
                  // where the view looks
                  const { position } = editor.focusIn(parent);
                  void project.pickMeshFiles().then((files) => addMeshes(files, { parent, position }));
              }
            : undefined,
        meshOn: editor ? (node) => void project.pickMeshFiles().then((files) => addMeshes(files, { node })) : undefined,
        collision: opened && loaded ? (place) => void generateCollision(place) : undefined,
        collisionFile: opened
            ? (place) => void project.pickCollisionFile().then((f) => pointCollision(f, place))
            : undefined,
        lookAtOn: (node) => {
            const done = addLookAt(scene, node);
            if (typeof done === 'string') return apply(done);
            apply(done.scene);
            if (done.message) apply(done.message);
        },
        cameraOn:
            loaded && viewer
                ? (node) => {
                      // at the node's transform, with the view's fov and the distance it looks
                      const view = getViewPose(viewer);
                      const focus = Math.hypot(...view.lookAt.map((v, i) => v - view.position[i])) || 1;
                      const added = addCamera(scene, node, { fov: view.fov, focus });
                      apply(added.scene, { kind: 'element', type: 'camera', id: added.id });
                  }
                : undefined,
        volumeOn:
            loaded && editor
                ? (node, shape) => {
                      const added = addVolume(scene, shape, editor.focusIn(node).radius, { node });
                      apply(added.scene, { kind: 'element', type: 'volume', id: added.id });
                  }
                : undefined
    });
    // the volume a new shape under a node joins: the one on it, or the one it places a shape of
    const volumeAt = (scene: Scene, node: number) => {
        if (node < 0) return null;
        const on = scene.doc.elements?.volume?.findIndex((v) => v.node === node) ?? -1;
        return on >= 0 ? on : (shapeOn(scene.doc, node)?.volume ?? null);
    };

    // the menus: what to do with projects, and with the document
    const menus = (
        <>
            <Menu
                label="File"
                items={[
                    { text: 'New…', icon: 'new', disabled: !!opened || converting, onSelect: () => void onNew() },
                    {
                        text: 'Open…',
                        icon: 'open',
                        disabled: !!opened || converting,
                        onSelect: () => void onOpenFolder()
                    },
                    {
                        text: 'Import…',
                        icon: 'import',
                        disabled: !!opened || converting,
                        title: "A published scene's folder, as a new project",
                        onSelect: () => void onImport()
                    },
                    null,
                    {
                        text: 'Close',
                        icon: 'close',
                        disabled: !opened,
                        title: 'Close, and go back to the start screen',
                        onSelect: () => leave({ page: 'start' })
                    },
                    {
                        text: 'Discard…',
                        icon: 'reset',
                        disabled: !project.session,
                        title: opened ? `Put ${opened.source.name} back as it was when you opened it` : undefined,
                        onSelect: () => void onDiscard()
                    }
                ]}
            />
            <Menu
                label="Edit"
                items={[
                    { text: 'Undo', icon: 'edit-undo', shortcut: '⌘Z', disabled: !store.canUndo, onSelect: undo },
                    { text: 'Redo', icon: 'edit-redo', shortcut: '⇧⌘Z', disabled: !store.canRedo, onSelect: redo },
                    null,
                    {
                        text: 'Delete',
                        icon: 'delete',
                        disabled: current.kind === 'scene',
                        title: 'Delete the selected node, element, animation or track',
                        onSelect: deleteSelected
                    }
                ]}
            />
        </>
    );

    const editing = !!opened && !!scene && !playing;

    return (
        <ClipboardBatch.Provider value={store.group}>
            <div className="studio">
                <Tooltips />
                {dragging && (
                    <div className={dropRefusal ? 'drop-hint refused' : 'drop-hint'}>
                        {dropRefusal ?? (converting ? `Drop to convert: ${ACCEPTED}` : 'Drop to import splats')}
                    </div>
                )}
                {playing && opened ? (
                    // playing takes the whole window: only the way back to editing stays
                    <div className="play-bar">
                        <span className="play-bar-dot" />
                        <span className="play-bar-name">{`Playing ${opened.source.name}`}</span>
                        {/* an error while playing, read in the log once stopped */}
                        {log.unread.some((entry) => entry.error) && (
                            <span
                                className="play-bar-alert"
                                data-tooltip={`${log.unread.filter((entry) => entry.error).at(-1)!.text}. Stop to see it in the log`}
                            />
                        )}
                        <Button
                            small
                            className="play"
                            icon={<span className="play-bar-stop" />}
                            title="Stop, and go back to editing"
                            onClick={() => setPlaying(false)}
                        >
                            Stop
                        </Button>
                    </div>
                ) : (
                    <MenuBar
                        className="menu-bar"
                        label="Studio"
                        home={
                            <>
                                <Icon name="logo" />
                                SuperSplat Studio
                            </>
                        }
                        menus={menus}
                    >
                        {converting && (
                            <span className="project">
                                <span className="kit-menu-divider" />
                                <span className="scene-name">Convert</span>
                                <Button
                                    small
                                    disabled={convertState.running}
                                    title={
                                        convertState.running
                                            ? 'Pause or cancel the conversion first'
                                            : handover
                                              ? `Reopen ${handover.name} with what has finished`
                                              : 'Back to the start screen'
                                    }
                                    onClick={() => {
                                        if (handover) {
                                            void reopenProject();
                                        } else {
                                            setConverting(false);
                                            enter({ page: 'start' });
                                        }
                                    }}
                                >
                                    {handover ? `Back to ${handover.name}` : 'Back'}
                                </Button>
                            </span>
                        )}
                        {opened && (
                            <span className="project">
                                <span className="kit-menu-divider" />
                                <span className="scene-name">{opened.source.name}</span>
                            </span>
                        )}
                    </MenuBar>
                )}

                {closing && opened && (
                    <CloseDialog
                        name={opened.source.name}
                        error={error}
                        onCancel={cancelDialog}
                        onClose={() => void finishAndClose(closing)}
                    />
                )}

                {importing && (
                    <ImportDialog
                        name={importing.name}
                        onCancel={() => setImporting(null)}
                        onChoose={() => void onImportInto()}
                    />
                )}

                {discarding && opened && (
                    <DiscardDialog
                        name={opened.source.name}
                        isNew={project.session?.original === null}
                        files={discarding}
                        onCancel={cancelDialog}
                        onDiscard={() => void discard()}
                    />
                )}

                {/* with no project open there's no log to look in: the latest unread shows here */}
                {!opened && notice && (
                    <div className={notice.error ? 'message error' : 'message'}>
                        {notice.text}
                        <Button small onClick={log.read}>
                            Dismiss
                        </Button>
                    </div>
                )}

                <main className="workspace">
                    {editing && (
                        <Resizable
                            edge="right"
                            defaultSize={256}
                            min={180}
                            max={560}
                            storageKey="studio-scene-manager"
                            label="Resize the Scene Manager"
                        >
                            <Outliner
                                doc={scene.doc}
                                ids={scene.ids}
                                selection={current}
                                onSelect={choose}
                                newItems={(parent) => newItems(scene.doc, adders(scene), parent, volumeAt(scene, parent))}
                                componentItems={(node) => componentItems(scene.doc, adders(scene), node)}
                                onRename={(renamed, name) => {
                                    const i = indexOf(scene.ids, renamed);
                                    if (i < 0) return;
                                    if (renamed.kind === 'node') edit(['nodes', i, 'name'], name);
                                    else if (renamed.kind === 'element') edit(['elements', renamed.type, i, 'name'], name);
                                }}
                                onDelete={(deleted) => {
                                    const i = indexOf(scene.ids, deleted);
                                    if (i < 0) return;
                                    if (deleted.kind === 'node') apply(deleteNode(scene, i), { kind: 'scene' });
                                    else if (deleted.kind === 'element')
                                        apply(deleteElement(scene, deleted.type, i), { kind: 'scene' });
                                }}
                                onMoveNode={(i, parent, before) => {
                                    const moved = moveNode(scene, i, parent, before);
                                    apply(moved);
                                    // a shape that was its volume's last takes the volume with it
                                    const gone = (scene.ids.elements.volume ?? []).findIndex(
                                        (id) => typeof moved !== 'string' && !moved.ids.elements.volume?.includes(id)
                                    );
                                    if (gone >= 0) {
                                        setMessage(
                                            `${volumeLabel(scene.doc, gone)} had no shapes left, so it went, with its effects and events`
                                        );
                                    }
                                }}
                                onMoveElement={(type, i, node) => apply(moveElement(scene, type, i, node))}
                                onDragChange={setDraggingRow}
                                componentDrag={draggedComponent}
                                hidden={hidden}
                                onHide={onHide}
                            />
                        </Resizable>
                    )}

                    <div className={emptyScene ? 'stage empty' : 'stage'}>
                        {converting ? (
                            <ConvertScreen onError={setMessage} returnTo={handover?.name ?? null} />
                        ) : opened && doc ? (
                            <ViewerView
                                source={opened.source}
                                initial={project.shownInitial ?? opened.document}
                                document={project.shown ?? doc}
                                playing={playing}
                                target={target}
                                tool={tool}
                                onSelect={onViewportSelect}
                                onCommit={onViewportCommit}
                                onPlacing={onPlacing}
                                onPlacingAnnotation={setPlacingAnnotation}
                                annotation={selectedAnnotation}
                                onSelectAnnotation={onSelectAnnotation}
                                onSeek={onSeek}
                                shown={shown}
                                hidden={hiddenNodes}
                                preview={preview}
                                playingEffects={playingEffects}
                                look={editingLook}
                                onViewer={onViewer}
                            />
                        ) : reopenTarget ? (
                            <ReopenPage
                                folder={reopenTarget}
                                onReopen={() => onOpenRecent(reopenTarget)}
                                onStart={() => enter({ page: 'start' })}
                            />
                        ) : (
                            <StartPage
                                recent={recent}
                                onNew={onNew}
                                onOpen={onOpenFolder}
                                onImport={onImport}
                                onOpenRecent={onOpenRecent}
                                onForgetRecent={onForgetRecent}
                                onConvert={() => {
                                    setMessage(null);
                                    enter({ page: 'convert' });
                                }}
                                onResumeConversion={onResumeConversion}
                            />
                        )}
                        {placingAnnotation && (
                            <div className="place-hint">Click a splat to put the annotation there. Escape cancels.</div>
                        )}
                        {emptyScene && !playing && (
                            <div className="empty-hint">
                                This experience has no splats yet. Add one from the Scene Manager&apos;s + menu, or drop
                                a file here.
                            </div>
                        )}
                        {editing && (
                            <EditToolbar
                                canUndo={store.canUndo}
                                canRedo={store.canRedo}
                                onUndo={undo}
                                onRedo={redo}
                                tool={tool}
                                onTool={toggleTool}
                                cameraMode={cameraMode}
                                onCameraMode={chooseCameraMode}
                                canPlay={loaded}
                                onPlay={() => setPlaying(true)}
                                shown={shown}
                                onShown={setShown}
                                preview={preview}
                                onPreview={setPreview}
                            />
                        )}
                    </div>

                    {editing && (
                        <Resizable
                            edge="left"
                            defaultSize={320}
                            min={260}
                            max={640}
                            storageKey="studio-inspector"
                            label="Resize the Inspector"
                        >
                            <aside className="inspector">
                                <Inspector
                                    scene={scene}
                                    selection={current}
                                    index={index}
                                    tab={tab}
                                    edit={edit}
                                    apply={apply}
                                    keying={keying}
                                    viewer={viewer}
                                    editor={editor}
                                    loaded={loaded}
                                    studio={project.studio}
                                    checks={project.checks}
                                    onCompression={(id, compression) => project.updateSplat(id, { settings: compression })}
                                    onCollisionFile={pointCollision}
                                    onImportSkybox={opened ? () => void project.pickSkyboxFile().then(pointSkybox) : null}
                                    onGenerateCollision={opened && loaded ? toGenerated : null}
                                    onCollisionSettings={project.updateCollision}
                                    onSeedAtView={loaded && viewer ? seedAtView : null}
                                    collisionState={project.collisionState}
                                    onChooseCollision={
                                        opened ? () => void project.pickCollisionFile().then((f) => pointCollision(f)) : null
                                    }
                                    onSelect={choose}
                                    shownLook={shownLook}
                                    onEditingLook={setEditingLook}
                                    onShowLook={(look) => {
                                        setShownLook(look);
                                        setSelection({ kind: 'scene' });
                                        setTab('look');
                                    }}
                                    onDragComponent={setDraggingRow}
                                    componentItems={(node) => componentItems(scene.doc, adders(scene), node)}
                                    assetUrl={
                                        opened
                                            ? (url) => new URL(url, new URL(scene.doc.baseUrl ?? '.', opened.source.base)).href
                                            : null
                                    }
                                />
                            </aside>
                        </Resizable>
                    )}
                    {editing && (
                        <Toolbar vertical tooltipSide="left" label="Panels" className="right-toolbar">
                            {SCENE_PANELS.map((p) => (
                                <ToolbarPanelButton
                                    key={p.id}
                                    icon={p.icon}
                                    label={p.label}
                                    active={current.kind === 'scene' && tab === p.id}
                                    onClick={() => {
                                        setSelection({ kind: 'scene' });
                                        setTab(p.id);
                                        setShownLook(null);
                                    }}
                                />
                            ))}
                        </Toolbar>
                    )}
                </main>

                {editing && dock === 'events' && (
                    <Resizable {...DOCK} storageKey="studio-events" label="Resize the Events panel">
                        <EventsPanel scene={scene} onChange={apply} edit={edit} onSelect={choose} />
                    </Resizable>
                )}

                {editing && dock === 'log' && (
                    <Resizable {...DOCK} storageKey="studio-log" label="Resize the Log">
                        <LogPanel entries={log.entries} onClear={log.clear} />
                    </Resizable>
                )}

                {editing && timeline && (
                    <Resizable {...DOCK} storageKey="studio-timeline" label="Resize the timeline">
                        <TimelinePanel
                            scene={scene}
                            editor={editor}
                            onChange={apply}
                            keying={keying}
                            keyTarget={keyTarget}
                            sequences={sequences}
                            incoming={incoming}
                            bounds={viewer?.sceneBounds ?? null}
                            selection={current}
                            selectedNode={selectedNode}
                            onSelect={choose}
                            onAnimationChange={(id) => {
                                setTimelineAnimation(id);
                                // the inspector follows when it shows an animation
                                if (current.kind === 'animation') setSelection({ kind: 'animation', id });
                            }}
                        />
                    </Resizable>
                )}

                {editing && (
                    <ProjectStatus
                        proxying={project.proxying ?? (fitting ? 'Fitting the collision’s volume' : null)}
                        awaitingStart={awaitingStart || project.migrating}
                        error={error}
                        dirty={project.dirty}
                        sources={project.usedSources}
                        unbuilt={project.unbuilt}
                        collisionDirty={project.collisionDirty}
                        onBuild={() => void onBuild()}
                        timeline={timeline}
                        onTimeline={toggleTimeline}
                        events={dock === 'events'}
                        onEvents={toggleEvents}
                        log={dock === 'log'}
                        onLog={toggleLog}
                        unread={log.unread}
                        // not the invalid document's entry, which the save status beside it says
                        notice={notice?.text === `Invalid, not saved: ${invalid}` ? null : notice}
                    />
                )}
            </div>
        </ClipboardBatch.Provider>
    );
};

export { App };
