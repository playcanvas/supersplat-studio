import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import { validateSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, GsplatAsset } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { Image as ImageIcon, Move, Play, Rotate3d } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';

import { runProxy } from './convert/proxy/run-proxy';
import { ACCEPTED, discardConversion, queue, unfinishedConversions } from './convert/queue';
import type { ConvertKind } from './convert/queue';
import type { SavedJob } from './convert/streamed-sog/job-persistence';
import { formatBytes } from './convert/streamed-sog/progress-model';
import type { Editor, EditorTarget, Tool, ViewportEdit } from './editor/editor';
import { BackgroundPanel } from './panels/background-panel';
import { CameraInspector } from './panels/camera-inspector';
import { ConvertScreen } from './panels/convert-screen';
import { ElementInspector } from './panels/element-inspector';
import { LookPanel } from './panels/look-panel';
import { NodeInspector } from './panels/node-inspector';
import { Outliner } from './panels/outliner';
import { parseRoute, showRoute } from './route';
import type { Route } from './route';
import { entryBytes, removeEntry, writeText } from './scene/folder';
import { openUrl } from './scene/load';
import type { OpenScene } from './scene/load';
import {
    addCamera,
    addNode,
    addSplat,
    deleteElement,
    deleteNode,
    indexOf,
    makeIds,
    moveElement,
    moveNode
} from './scene/ops';
import type { Scene, Selection } from './scene/ops';
import {
    checkSource,
    createProject,
    defaultCompression,
    isBuilt,
    isProject,
    openProject,
    plannedAsset,
    rememberSource,
    sameStat,
    statOf,
    withProxies,
    writeProxy,
    writeStudio
} from './scene/project';
import type { Compression, SourceRecord, Stat, StudioFile } from './scene/project';
import { addRecent, listRecent, removeRecent, requestAccess } from './scene/recent';
import type { RecentFolder } from './scene/recent';
import { copyIn, pickSplats, splatFormat } from './scene/splat-files';
import { useDocumentStore } from './scene/store';
import {
    Button,
    ClipboardBatch,
    Dialog,
    Icon,
    Menu,
    MenuBar,
    Panel,
    PanelHeader,
    PanelSectionBar,
    StatusBar,
    StatusButton,
    StatusSpacer,
    Toolbar,
    ToolbarButton,
    ToolbarPanelButton,
    ToolbarSeparator,
    ToolbarTool,
    ToolbarWell,
    Tooltips
} from './ui-kit';
import { ViewerView } from './viewer-view';

type Tab = 'look' | 'background';

// the scene's side panels, opened from the right toolbar into the inspector column
const PANELS: { id: Tab; label: string; icon: string | ReactNode }[] = [
    { id: 'look', label: 'Look', icon: 'colors' },
    { id: 'background', label: 'Background', icon: <ImageIcon /> }
];

// What Studio saves must load in this viewer, so it passes the strict check
const validate = (doc: ExperienceSettingsV3) => {
    try {
        validateSettings(doc, { strict: true });
        return null;
    } catch (err) {
        return (err as Error).message;
    }
};

const serialize = (doc: ExperienceSettingsV3) => `${JSON.stringify(doc, null, 4)}\n`;

// a folder project's settings.json is written this long after the last edit, so a drag is one write
const AUTOSAVE_MS = 500;

// The files and folders directly in the project folder that a document uses: the first part of
// each asset's url
const usedEntries = (doc: ExperienceSettingsV3 | null) =>
    new Set(
        Object.values(doc?.assets ?? {}).flatMap((list) =>
            (Array.isArray(list) ? list : []).flatMap((asset: { url?: unknown }) =>
                typeof asset?.url === 'string' ? [asset.url.split('/')[0]] : []
            )
        )
    );

/**
 * A folder project's session: the folder as it was when the project opened, which Discard puts
 * back, and the files Studio has put in it since.
 */
type Session = {
    /** settings.json as it was, or null when there was none (a new experience). */
    original: string | null;
    /** Files and folders directly in the project folder that Studio created. */
    created: string[];
};

const download = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
};

// development: ?scene=<served folder>/ opens a scene from a url, in place of the page in the path
const devScene = !!new URLSearchParams(location.search).get('scene');

// a keydown in a text field undoes the text, not the document
const typingIn = (target: EventTarget | null) =>
    target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type === 'text');

const App = () => {
    const store = useDocumentStore();
    const { scene, edit, reset, replace, amend, undo, redo } = store;
    const doc = scene?.doc ?? null;
    // the scene now, for work that finishes after an await
    const sceneRef = useRef(scene);
    useEffect(() => {
        sceneRef.current = scene;
    }, [scene]);
    const [opened, setOpened] = useState<OpenScene | null>(null);
    // the document the folder's settings.json holds: written, or as opened
    const [saved, setSaved] = useState<ExperienceSettingsV3 | null>(null);
    // why the document can't be written, or null
    const error = useMemo(() => (doc ? validate(doc) : null), [doc]);
    // changes the folder (or a download) doesn't have yet
    const dirty = doc !== saved;
    // a folder project's session, for Close and Discard
    const [session, setSession] = useState<Session | null>(null);
    // the document is finished (a new or migrated one completes once the splat loads), so may be written
    const [settled, setSettled] = useState(false);
    const [selection, setSelection] = useState<Selection>({ kind: 'scene' });
    const [tab, setTab] = useState<Tab>('look');
    const [viewer, setViewer] = useState<ViewerHandle | null>(null);
    const [editor, setEditor] = useState<Editor | null>(null);
    // playing the experience, rather than editing it
    const [playing, setPlaying] = useState(false);
    const [tool, setTool] = useState<Tool>('translate');
    const [message, setMessage] = useState<string | null>(null);
    const [recent, setRecent] = useState<RecentFolder[]>([]);
    // asking before closing a project with changes that aren't written, and where to go once it closes
    const [closing, setClosing] = useState<Route | null>(null);
    // asking before Discard, with what it removes
    const [discarding, setDiscarding] = useState<{ name: string; bytes: number }[] | null>(null);
    // the open folder project's id in the recent list, which its url names
    const [openedId, setOpenedId] = useState<string | null>(null);
    // an experience's page with nothing open (reloaded, or come back to): its folder, to reopen
    // with a click, as the browser asks for permission again
    const [reopenTarget, setReopenTarget] = useState<RecentFolder | null>(null);
    // converting files, the third place beside the start screen and a project
    const [converting, setConverting] = useState(() => !devScene && parseRoute(location.pathname).page === 'convert');
    const convertState = useSyncExternalStore(queue.subscribe, queue.getState);
    // streamed SOGs left unfinished, which the start screen offers to resume
    const [unfinished, setUnfinished] = useState<SavedJob[]>([]);
    // the open project's studio.json, as Studio last wrote it; the ref for work across awaits
    const [studio, setStudio] = useState<StudioFile | null>(null);
    const studioRef = useRef<StudioFile | null>(null);
    // what each source was found to be when last checked, by record id: absent until checked
    const [checks, setChecks] = useState<Record<string, 'ok' | 'missing' | 'unchecked'>>({});
    // making proxies, in words, while it goes
    const [proxying, setProxying] = useState<string | null>(null);

    const fail = useCallback((err: unknown) => setMessage((err as Error).message), []);
    // puts the url back to the page showing, for handlers set up before it's known
    const restoring = useRef<() => void>(() => undefined);
    // counts closings, so a write scheduled before one, or a url for the project closed, never
    // happens after it
    const closings = useRef(0);

    useEffect(() => {
        listRecent().then(setRecent, () => setRecent([]));
    }, []);

    // Opens a scene. A folder project's session starts here, or carries on from the one that
    // closed it to convert. A folder project's page is its own url: a new history entry, or in
    // place of the current one (coming back from converting for it)
    const open = useCallback(
        (next: OpenScene, carried?: Session, replaceRoute = false) => {
            setOpened(next);
            studioRef.current = next.studio ?? null;
            setStudio(next.studio ?? null);
            setChecks({});
            setOpenedId(null);
            setReopenTarget(null);
            setPlaying(false);
            reset(next.document);
            setSelection({ kind: 'scene' });
            // a new experience isn't on disk until it's written; an opened one is, even migrated
            setSaved(next.unsaved ? null : next.document);
            setSettled(!next.complete);
            setSession(
                next.source.kind !== 'folder'
                    ? null
                    : carried
                      ? { ...carried, created: [...carried.created, ...(next.created ?? [])] }
                      : { original: next.original ?? null, created: next.created ?? [] }
            );
            setMessage(
                next.loadedVersion === 3 || next.unsaved
                    ? null
                    : `Migrated from v${next.loadedVersion}. Your first change writes settings.json as v3.`
            );
            if (next.source.kind === 'folder') {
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
            }
        },
        [reset]
    );

    const onOpenFolder = async () => {
        try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            open(await openProject(handle));
        } catch (err) {
            if ((err as Error).name !== 'AbortError') fail(err);
        }
    };

    const onOpenRecent = async (folder: RecentFolder) => {
        try {
            if (!(await requestAccess(folder.handle))) {
                setMessage(`Studio needs permission to open ${folder.name}`);
                return;
            }
            // a folder that isn't a project (one from before projects) leaves the list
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

    // takes a folder off the recent list, leaving the folder as it is
    const onForgetRecent = async (folder: RecentFolder) => {
        try {
            setRecent(await removeRecent(folder.handle));
        } catch (err) {
            fail(err);
        }
    };

    // A new experience is a project in a folder chosen: studio.json, and an empty document for its
    // build folder. A folder that holds a project or an experience already opens instead
    const onNew = async () => {
        setMessage(null);
        try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            if (await isProject(handle)) {
                open(await openProject(handle));
                setMessage((m) => `${handle.name} holds a project already, so it opened${m ? `. ${m}` : ''}`);
            } else {
                open(await createProject(handle));
            }
        } catch (err) {
            if ((err as Error).name !== 'AbortError') fail(err);
        }
    };

    // the start screen lists unfinished conversions whenever it shows
    const onStart = !opened && !converting && !reopenTarget;
    useEffect(() => {
        if (!onStart) return;
        let cancelled = false;
        unfinishedConversions().then(
            (jobs) => {
                if (!cancelled) setUnfinished(jobs);
            },
            () => undefined
        );
        return () => {
            cancelled = true;
        };
    }, [onStart]);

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

    const onDiscardConversion = async (saved: SavedJob) => {
        await discardConversion(saved);
        setUnfinished((jobs) => jobs.filter((job) => job.snapshot.id !== saved.snapshot.id));
    };

    // development: ?scene=<served folder>/&content=<splat file, for v1 and v2 settings>
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const base = params.get('scene');
        if (base) openUrl(base, params.get('content') ?? undefined).then(open, fail);
    }, [open, fail]);

    // development hooks, for driving Studio without the pickers (such as with a folder in the
    // origin's private file system)
    useEffect(() => {
        if (!import.meta.env.DEV) return;
        const hooks = window as unknown as Record<string, unknown>;
        hooks.studioOpenFolder = async (handle: FileSystemDirectoryHandle) => open(await openProject(handle));
        hooks.studioNew = async (handle: FileSystemDirectoryHandle) => open(await createProject(handle));
        // a new project in a folder, with a file at its top copied into build/ on a node
        hooks.studioMakeExperience = async (handle: FileSystemDirectoryHandle, asset: GsplatAsset) => {
            const scene = await createProject(handle);
            if (scene.source.kind !== 'folder') return;
            const url = await copyIn(scene.source.handle, await handle.getFileHandle(asset.url));
            const document = addSplat({ doc: scene.document, ids: makeIds(scene.document) }, { ...asset, url }).scene
                .doc;
            open({ ...scene, document, created: [url] });
        };
        hooks.studioDocument = () => doc;
        hooks.studioViewer = () => viewer;
        hooks.studioEditor = () => editor;
        hooks.studioStore = () => store;
        hooks.studioSelect = setSelection;
        hooks.studioRecent = () => recent;
        hooks.studioPlay = setPlaying;
    }, [open, doc, viewer, editor, store, recent]);

    // Once the splat loads, the opened scene may finish its document: a v1 or v2 one is migrated
    // again with the splat's bounds, a new one takes its start camera from the view. The viewer
    // takes the finished document; its animations play when the experience does
    useEffect(() => {
        const complete = opened?.complete;
        if (!viewer || !complete) return;
        let done = false;
        const run = () => {
            if (done || !viewer.state.loaded) return;
            const completed = complete(viewer);
            if (!completed) return;
            done = true;
            viewer.applySettings(completed);
            replace(completed);
            // a migrated one is what the folder holds, until it's changed; a new one is written now
            if (!opened.unsaved) setSaved(completed);
            setSettled(true);
        };
        run();
        const loaded = viewer.events.on('loaded:changed', run);
        return () => loaded.off();
    }, [viewer, opened, replace]);

    // undo and redo from the keyboard, and while editing: W move, E rotate, F frame the selection
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            // the close and discard dialogs take the keyboard: Escape cancels them
            if (closing || discarding) {
                if (e.key === 'Escape') {
                    setClosing(null);
                    setDiscarding(null);
                    restoring.current();
                }
                return;
            }
            if (playing || typingIn(e.target) || e.target instanceof HTMLSelectElement) return;
            const key = e.key.toLowerCase();
            if (e.metaKey || e.ctrlKey) {
                if (key === 'z' && !e.shiftKey) undo();
                else if ((key === 'z' && e.shiftKey) || key === 'y') redo();
                else return;
            } else if (e.altKey || editor?.camera.flying) {
                return;
            } else if (key === 'w') {
                setTool('translate');
            } else if (key === 'e') {
                setTool('rotate');
            } else if (key === 'f') {
                editor?.focus();
            } else {
                return;
            }
            e.preventDefault();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [undo, redo, playing, editor, closing, discarding]);

    // A change to the project's studio.json: shown at once, and written to its folder in order
    const studioWrites = useRef<Promise<unknown>>(Promise.resolve());
    const updateStudio = (change: (s: StudioFile) => StudioFile) => {
        const root = opened?.source.kind === 'folder' ? opened.source.root : null;
        if (!studioRef.current || !root) return;
        const next = change(studioRef.current);
        studioRef.current = next;
        setStudio(next);
        studioWrites.current = studioWrites.current.then(() => writeStudio(root, next)).catch(fail);
    };
    const updateRecord = (id: string, change: Partial<SourceRecord>) =>
        updateStudio((s) => ({ ...s, sources: s.sources.map((r) => (r.id === id ? { ...r, ...change } : r)) }));

    // the document as the viewer shows it: a splat not built from its source as it is, its proxy
    const shownInitial = useMemo(() => opened && withProxies(opened.document, opened.studio), [opened]);
    const shown = useMemo(() => doc && withProxies(doc, studio), [doc, studio]);
    // the project's sources the document uses, and those whose splats need building
    const usedSources = useMemo(
        () => (studio && doc ? studio.sources.filter((r) => doc.assets.gsplat?.some((a) => a.url === r.url)) : []),
        [studio, doc]
    );
    const unbuilt = usedSources.filter((r) => !isBuilt(r));

    // a structural edit: applied, or its reason for refusing shown
    const apply = (result: Scene | string, select?: Selection) => {
        if (typeof result === 'string') {
            setMessage(result);
            return;
        }
        store.apply(result);
        if (select) setSelection(select);
    };

    // Splat files, picked or dropped: each copied into the project's folder (under a free name)
    // on a new node, all in one undo step, with the last node selected so the gizmo is on it.
    // Copying can take a while, so they join the scene as it is by then. Files Studio can't add
    // are named in a message
    const addSplatFiles = async (files: (FileSystemFileHandle | File)[]) => {
        const source = opened?.source;
        if (source?.kind !== 'folder') return;
        const skipped: string[] = [];
        const assets: GsplatAsset[] = [];
        try {
            for (const file of files) {
                const format = splatFormat(file.name);
                if (!format) {
                    skipped.push(file.name);
                    continue;
                }
                const url = await copyIn(source.handle, file);
                setSession((s) => s && { ...s, created: [...s.created, url] });
                assets.push({ name: url.replace(/\.[^.]+$/, ''), url, format });
            }
        } catch (err) {
            fail(err);
        }
        let next = sceneRef.current;
        let id: string | null = null;
        for (const asset of assets) {
            if (!next) break;
            const added = addSplat(next, asset);
            next = added.scene;
            id = added.id;
        }
        if (next && id) addToScene(next, id);
        if (skipped.length) {
            setMessage(`Studio can't add ${skipped.join(', ')}: only .ply, .sog, .spz and .lcc2 files`);
        }
    };

    // splats just added, with the last one's node selected so the gizmo is on it
    const addToScene = (next: Scene, id: string) => {
        apply(next, { kind: 'node', id });
        // the viewer doesn't reveal a scene it opened with no splats, even once one is added: the
        // first one starts it again, with the document (and project) as they are now
        const withSplats = next.doc;
        const project = studioRef.current ?? undefined;
        setOpened((o) =>
            o && !o.document.elements?.splat?.length ? { ...o, document: withSplats, studio: project } : o
        );
    };

    // A proxy of a source as it is now, written over its old one or as a new one
    const makeProxyOf = async (file: File, replaces?: string) => {
        const root = opened?.source.kind === 'folder' ? opened.source.root : null;
        if (!root || !studioRef.current) throw new Error('No project is open');
        setProxying(`Making a proxy of ${file.name}`);
        try {
            const result = await runProxy(file, studioRef.current.proxyTarget, (done) =>
                setProxying(`Making a proxy of ${file.name}: ${Math.round(done * 100)}%`)
            );
            return { ...result, path: await writeProxy(root, file.name, result.ply, replaces) };
        } finally {
            setProxying(null);
        }
    };

    // Files coming into a project: a PLY is a source, kept where it is, shown by a proxy made now
    // and built later; a file in a format the viewer reads as it is is copied into the build
    // folder. Each joins on a node of its own, in one undo step
    const addFiles = async (files: { file: File; handle: FileSystemFileHandle | null }[]) => {
        const source = opened?.source;
        if (source?.kind !== 'folder' || !studioRef.current) return;
        const plys = files.filter(({ file }) => file.name.toLowerCase().endsWith('.ply'));
        const others = files.filter((f) => !plys.includes(f));
        const refused: string[] = [];
        const assets: GsplatAsset[] = [];
        try {
            for (const { file, handle } of plys) {
                // a source is read again to check and build it, which takes its handle
                if (!handle) {
                    refused.push(file.name);
                    continue;
                }
                const proxy = await makeProxyOf(file);
                const compression = defaultCompression(proxy.sourceCount);
                const asset = await plannedAsset(source.handle, studioRef.current, file.name, compression);
                const record: SourceRecord = {
                    id: crypto.randomUUID(),
                    url: asset.url,
                    name: file.name,
                    ...statOf(file),
                    count: proxy.sourceCount,
                    proxy: proxy.path,
                    compression,
                    built: null
                };
                await rememberSource(studioRef.current, record, handle);
                updateStudio((s) => ({ ...s, sources: [...s.sources, record] }));
                assets.push(asset);
            }
        } catch (err) {
            fail(err);
        }
        let next = sceneRef.current;
        let id: string | null = null;
        for (const asset of assets) {
            if (!next) break;
            const added = addSplat(next, asset);
            next = added.scene;
            id = added.id;
        }
        if (next && id) addToScene(next, id);
        if (others.length) await addSplatFiles(others.map((f) => f.handle ?? f.file));
        if (refused.length) {
            setMessage(
                `Studio can't keep track of ${refused.join(', ')}: add it with + Splat, or drag it from Finder or Explorer`
            );
        }
    };

    // A source found changed has its proxy made again, and its splat needs building; one Studio
    // can't read is marked. Without asking: a source this visit has no access to stays unchecked
    const checkSources = async (ask: boolean, only?: SourceRecord[]) => {
        const project = studioRef.current;
        if (!project) return [];
        const found: { record: SourceRecord; file: File | null; handle: FileSystemFileHandle | null }[] = [];
        for (const record of only ?? usedSources) {
            const check = await checkSource(project, record, ask).catch(() => ({ state: 'missing' as const }));
            setChecks((c) => ({ ...c, [record.id]: check.state }));
            if (check.state !== 'ok') {
                found.push({ record, file: null, handle: null });
                continue;
            }
            let current = record;
            if (!sameStat(statOf(check.file), record)) {
                const proxy = await makeProxyOf(check.file, record.proxy);
                current = { ...record, ...statOf(check.file), count: proxy.sourceCount };
                updateRecord(record.id, current);
            }
            found.push({ record: current, file: check.file, handle: check.handle });
        }
        return found;
    };
    const checkRef = useRef(checkSources);
    useEffect(() => {
        checkRef.current = checkSources;
    });
    // when a project opens, and whenever Studio comes back to the front (a source may have been
    // saved from the editor meanwhile)
    const projectOpen = !!studio && !!opened;
    useEffect(() => {
        if (!projectOpen) return;
        let checking = false;
        const check = () => {
            if (checking || document.visibilityState !== 'visible') return;
            checking = true;
            void checkRef
                .current(false)
                .catch(fail)
                .finally(() => {
                    checking = false;
                });
        };
        check();
        window.addEventListener('focus', check);
        return () => window.removeEventListener('focus', check);
    }, [projectOpen, opened, fail]);

    // a project closed to build, which reopens with what was built
    const [returnTo, setReturnTo] = useState<{
        handle: FileSystemDirectoryHandle;
        name: string;
        /** Its id in the recent list, for the url. */
        id: string | null;
        /** The project's session, which carries on when it reopens. */
        session: Session;
        /** The builds' queue items. */
        ids: string[];
        /** Each build: its queue item, its source, and what it was built from. */
        builds: { id: string; record: string; stat: Stat; compression: Compression }[];
    } | null>(null);

    const onAddSplat = async () => {
        try {
            const handles = await pickSplats();
            if (!handles.length) return;
            await addFiles(
                await Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })))
            );
        } catch (err) {
            fail(err);
        }
    };

    // Build: each splat whose output isn't from its source as it is now, compressed as it is to be,
    // is converted into the build folder. Sources are read again first, asking for access (from
    // the click). Converting needs the whole machine, so the project closes, and reopens after
    const onBuild = async () => {
        const source = opened?.source;
        if (source?.kind !== 'folder' || !studioRef.current) return;
        setMessage(null);
        try {
            const found = await checkSources(true);
            const unread = found.filter((f) => !f.file).map((f) => f.record.name);
            const toBuild = found.filter((f) => f.file && !isBuilt(f.record));
            if (!toBuild.length) {
                setMessage(
                    unread.length ? `Studio can't read ${unread.join(', ')}, so can't build it` : 'Every splat is built'
                );
                return;
            }
            if (!(await flush())) {
                setMessage(`Fix this first, so the project can be written before building: ${error}`);
                return;
            }
            await studioWrites.current;
            const { ids } = queue.add(
                toBuild.map((f) => ({
                    file: f.file!,
                    handle: f.handle,
                    kind: (f.record.compression.format === 'streamed-sog' ? 'streamed' : 'sog') as ConvertKind,
                    folder: source.handle
                }))
            );
            setReturnTo({
                handle: source.root,
                name: source.name,
                id: openedId,
                session: session ?? { original: null, created: [] },
                ids,
                builds: toBuild.map((f, i) => ({
                    id: ids[i],
                    record: f.record.id,
                    stat: statOf(f.file!),
                    compression: f.record.compression
                }))
            });
            closeProject();
            setConverting(true);
            if (openedId) showRoute({ page: 'experience', id: openedId, convert: true });
            void queue.start().catch(fail);
            if (unread.length) setMessage(`Studio can't read ${unread.join(', ')}, so is building the rest`);
        } catch (err) {
            fail(err);
        }
    };

    // The project back from building: each splat built names its output, and the output it
    // replaces goes. One that didn't finish is named, to build again
    const reopenProject = async () => {
        const back = returnTo;
        if (!back) return;
        setReturnTo(null);
        const items = queue.getState().items.filter((item) => back.ids.includes(item.id));
        const unfinished = items.filter((item) => item.status !== 'done').map((item) => item.file.name);
        queue.removeAll(items.filter((item) => item.status !== 'paused').map((item) => item.id));
        try {
            const scene = await openProject(back.handle);
            let doc = scene.document;
            let project = scene.studio;
            const built: string[] = [];
            if (project && scene.source.kind === 'folder') {
                for (const b of back.builds) {
                    const item = items.find((i) => i.id === b.id);
                    const record: SourceRecord | undefined = project.sources.find((r) => r.id === b.record);
                    if (item?.status !== 'done' || !item.result || !record) continue;
                    const url = item.result.path;
                    if (record.url !== url) {
                        const gsplat = doc.assets.gsplat?.map((a) =>
                            a.url === record.url ? { ...a, url, format: b.compression.format } : a
                        );
                        doc = { ...doc, assets: { ...doc.assets, gsplat } };
                        const old = record.url.split('/')[0];
                        if (old !== url.split('/')[0]) await removeEntry(scene.source.handle, old);
                    }
                    project = {
                        ...project,
                        sources: project.sources.map((r): SourceRecord =>
                            r.id === record.id
                                ? { ...r, ...b.stat, url, built: { ...b.stat, compression: b.compression } }
                                : r
                        )
                    };
                    built.push(record.name);
                }
                await writeStudio(back.handle, project);
            }
            setConverting(false);
            open(
                { ...scene, document: doc, studio: project, unsaved: scene.unsaved || doc !== scene.document },
                back.session,
                true
            );
            const parts = [
                built.length ? `Built ${built.join(', ')}` : '',
                unfinished.length ? `${unfinished.join(', ')} didn't finish building: Build again to retry` : ''
            ].filter(Boolean);
            setMessage(parts.join('. ') || null);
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
            if (!returnTo || reopening.current) return;
            const state = queue.getState();
            const items = state.items.filter((item) => returnTo.ids.includes(item.id));
            if (state.running || !items.every((item) => ['done', 'failed', 'cancelled'].includes(item.status))) return;
            reopening.current = true;
            void reopenProject().finally(() => {
                reopening.current = false;
            });
        };
    });
    useEffect(() => queue.subscribe(() => checkHandover.current()), []);

    // Splat files dropped on the window add to the open project. While files are dragged over it,
    // a hint says they will be added, or why they can't be
    const dropRefusal = converting
        ? null
        : !opened
          ? 'Open a project to add splats to it'
          : opened.source.kind !== 'folder'
            ? 'Only a project opened from a folder can add splats'
            : playing
              ? 'Stop playing to add splats'
              : proxying
                ? 'Wait for the proxy to be made'
                : null;
    const [dragging, setDragging] = useState(false);
    // dropped files go to the project, or to Convert, which keeps their handles so a streamed SOG
    // can resume after a reload
    const addDropped = async (dropped: { file: File; handle: Promise<FileSystemHandle | null> | null }[]) => {
        const files = await Promise.all(
            dropped.map(async ({ file, handle }) => {
                const h = await handle?.catch(() => null);
                return { file, handle: h?.kind === 'file' ? (h as FileSystemFileHandle) : null };
            })
        );
        if (!converting) {
            await addFiles(files);
            return;
        }
        const { skipped } = queue.add(files);
        if (skipped.length) setMessage(`Studio can't convert ${skipped.join(', ')}: only ${ACCEPTED} files`);
    };
    const drop = useRef({ refusal: dropRefusal, add: addDropped });
    useEffect(() => {
        drop.current = { refusal: dropRefusal, add: addDropped };
    });
    useEffect(() => {
        let depth = 0;
        const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
        const onEnter = (e: DragEvent) => {
            if (!hasFiles(e)) return;
            depth++;
            setDragging(true);
        };
        const onLeave = (e: DragEvent) => {
            if (!hasFiles(e) || --depth > 0) return;
            depth = 0;
            setDragging(false);
        };
        // the browser would otherwise open a file dropped anywhere, leaving Studio
        const onOver = (e: DragEvent) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            e.dataTransfer!.dropEffect = drop.current.refusal ? 'none' : 'copy';
        };
        const onDrop = (e: DragEvent) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            depth = 0;
            setDragging(false);
            const { refusal, add } = drop.current;
            if (refusal) {
                setMessage(refusal);
                return;
            }
            // read now, handles included: the list empties once the event is over
            const items = [...e.dataTransfer!.items].filter((item) => item.kind === 'file') as (DataTransferItem & {
                getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
            })[];
            const dropped = items.flatMap((item) => {
                const file = item.getAsFile();
                return file ? [{ file, handle: item.getAsFileSystemHandle?.() ?? null }] : [];
            });
            void add(dropped);
        };
        window.addEventListener('dragenter', onEnter);
        window.addEventListener('dragleave', onLeave);
        window.addEventListener('dragover', onOver);
        window.addEventListener('drop', onDrop);
        return () => {
            window.removeEventListener('dragenter', onEnter);
            window.removeEventListener('dragleave', onLeave);
            window.removeEventListener('dragover', onOver);
            window.removeEventListener('drop', onDrop);
        };
    }, []);

    // A folder project keeps its folder in step: each change is written to settings.json shortly
    // after it's made, once the document is valid. Writes go one at a time, in order
    const writing = useRef<Promise<unknown>>(Promise.resolve());
    const write = useCallback(
        (handle: FileSystemDirectoryHandle, next: ExperienceSettingsV3) => {
            const done = writing.current.then(async () => {
                await writeText(handle, 'settings.json', serialize(next));
                setSaved(next);
            });
            writing.current = done.catch(fail);
            return done;
        },
        [fail]
    );
    const folderHandle = opened?.source.kind === 'folder' ? opened.source.handle : null;
    useEffect(() => {
        if (!folderHandle || !doc || error || doc === saved || !settled) return;
        const at = closings.current;
        const timer = setTimeout(() => {
            if (closings.current === at) void write(folderHandle, doc);
        }, AUTOSAVE_MS);
        return () => clearTimeout(timer);
    }, [folderHandle, doc, error, saved, settled, write]);

    // Writes the document now rather than shortly; false when it's invalid, so can't be
    const flush = async () => {
        await writing.current;
        if (!folderHandle || !doc || doc === saved) return true;
        if (error) return false;
        await write(folderHandle, doc);
        return true;
    };

    // A project opened from a url can't be written: its settings.json downloads
    const onDownload = () => {
        if (!doc || error) return;
        download('settings.json', serialize(doc));
        setMessage('Downloaded settings.json');
        setSaved(doc);
    };

    // Back to the start screen, where another project is opened or started
    const closeProject = () => {
        closings.current++;
        setClosing(null);
        setDiscarding(null);
        setOpened(null);
        // the viewport unmounts with its viewer, which is destroyed
        setViewer(null);
        setEditor(null);
        reset(null);
        setSaved(null);
        setSession(null);
        setSelection({ kind: 'scene' });
        setPlaying(false);
        setMessage(null);
    };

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
            ? returnTo?.id
                ? { page: 'experience', id: returnTo.id, convert: true }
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

    // Closing a folder project writes what's left to write, then removes the files Studio put in
    // the folder that settings.json doesn't use: an import undone, or a splat deleted. Its last
    // changes, if they're invalid, aren't written: closing asks first
    const finishAndClose = async (to: Route) => {
        const handle = folderHandle;
        const created = session?.created ?? [];
        try {
            await flush();
            const used = usedEntries(error ? saved : doc);
            if (handle) for (const name of created) if (!used.has(name)) await removeEntry(handle, name);
        } catch (err) {
            fail(err);
            return;
        }
        closeProject();
        enter(to);
    };

    // Leaving the project for another page closes it, asking first when that loses changes
    const leave = (to: Route) => {
        if (folderHandle ? !!error && doc !== saved : doc !== saved) setClosing(to);
        else void finishAndClose(to);
    };

    const onClose = () => leave({ page: 'start' });

    const cancelClosing = () => {
        setClosing(null);
        restoreRoute();
    };

    useEffect(() => {
        restoring.current = restoreRoute;
    });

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
                } else if (returnTo) {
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

    // the page in the url when Studio loads (Convert shows from the start), unless a development
    // scene opens instead
    useEffect(() => {
        if (devScene) return;
        const route = parseRoute(location.pathname);
        if (route.page === 'experience') showReopen(route.id);
        else showRoute(route, true);
        // once, on load
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Discard puts the folder back as it was when the project opened, after asking with what goes
    const onDiscard = async () => {
        if (!folderHandle || !session) return;
        try {
            const names = [...new Set(session.created)];
            setDiscarding(
                await Promise.all(names.map(async (name) => ({ name, bytes: await entryBytes(folderHandle, name) })))
            );
        } catch (err) {
            fail(err);
        }
    };

    // settings.json goes back first, so it never names a file that has gone; then Studio's files go.
    // The project reopens as it was, or a new one closes
    const discard = async () => {
        const handle = folderHandle;
        const root = opened?.source.kind === 'folder' ? opened.source.root : null;
        const was = session;
        if (!handle || !root || !was) return;
        closeProject();
        try {
            await writing.current;
            if (was.original === null) await removeEntry(handle, 'settings.json');
            else await writeText(handle, 'settings.json', was.original);
            for (const name of new Set(was.created)) await removeEntry(handle, name);
            if (was.original !== null) open(await openProject(root));
            else enter({ page: 'start' });
            setMessage(`Discarded the changes to ${root.name}`);
        } catch (err) {
            fail(err);
        }
    };

    // leaving the page with changes not yet written asks first
    useEffect(() => {
        if (!opened || !dirty) return;
        const onBeforeUnload = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            // older browsers ask only when this is set
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [opened, dirty]);

    // the selection, resolved to an index; an entry gone (deleted, or undone away) selects the scene
    const index = scene ? indexOf(scene.ids, selection) : -1;
    const current: Selection = index >= 0 ? selection : { kind: 'scene' };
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
    // camera takes that view, on the splat's node. It joins the step that added the splat, so the
    // document is only briefly without one, and undo takes both back
    const awaitingStart = !!doc?.elements?.splat?.length && doc.start?.camera === undefined;
    // an experience with no splats yet, whose viewer has nothing to load
    const emptyScene = !!opened && !!doc && !doc.elements?.splat?.length;
    useEffect(() => {
        const current = sceneRef.current;
        if (!awaitingStart || !loaded || !viewer || !editor || !viewer.sceneBounds || !current) return;
        const node = current.doc.elements!.splat![0].node;
        const added = addCamera(current, node, getViewPose(viewer, node)).scene;
        const cameras = [...added.doc.elements!.camera!];
        cameras[cameras.length - 1] = { ...cameras[cameras.length - 1], name: 'Start' };
        amend({ ...added, doc: { ...added.doc, elements: { ...added.doc.elements, camera: cameras } } });
    }, [awaitingStart, loaded, viewer, editor, amend]);

    // what the viewport's gizmos are on: a node or a camera
    const targetKind =
        current.kind === 'node' ? 'node' : current.kind === 'element' && current.type === 'camera' ? 'camera' : null;
    const target = useMemo<EditorTarget | null>(
        () => (targetKind ? { kind: targetKind, index } : null),
        [targetKind, index]
    );

    // a camera or node clicked in the viewport, or nothing (the scene)
    const onViewportSelect = useCallback(
        (picked: EditorTarget | null) => {
            if (!picked) {
                setSelection({ kind: 'scene' });
                return;
            }
            const id =
                picked.kind === 'camera' ? scene?.ids.elements.camera?.[picked.index] : scene?.ids.nodes[picked.index];
            if (!id) return;
            setSelection(picked.kind === 'camera' ? { kind: 'element', type: 'camera', id } : { kind: 'node', id });
        },
        [scene]
    );

    // a move or turn in the viewport, as one edit
    const onViewportCommit = useCallback(
        (change: ViewportEdit) => {
            if (!doc) return;
            if (change.kind === 'node') {
                edit(['nodes', change.index, 'transform'], change.transform);
            } else {
                const camera = doc.elements?.camera?.[change.index];
                if (camera) edit(['elements', 'camera', change.index], { ...camera, ...change.pose });
            }
        },
        [doc, edit]
    );

    const onViewer = useCallback((next: ViewerHandle | null, nextEditor: Editor | null) => {
        setViewer(next);
        setEditor(nextEditor);
    }, []);

    const inspector = () => {
        if (!scene || !doc) return null;
        const selected = selectedInspector(scene, doc);
        if (selected) return <div className="panel">{selected}</div>;
        const panel = PANELS.find((p) => p.id === tab)!;
        return (
            <>
                <PanelHeader icon={panel.icon} title={panel.label} />
                <div className="panel">
                    {tab === 'look' && <LookPanel doc={doc} edit={edit} />}
                    {tab === 'background' && <BackgroundPanel doc={doc} edit={edit} />}
                </div>
            </>
        );
    };

    // the inspector for a selected node or element, or null for the scene
    // a splat element's source, with what Studio last found it to be
    const sourceOf = (d: ExperienceSettingsV3, type: string, index: number) => {
        const gsplat = type === 'splat' ? d.elements?.splat?.[index]?.gsplat : undefined;
        const url = gsplat === undefined ? undefined : d.assets.gsplat?.[gsplat]?.url;
        const record = studio?.sources.find((r) => r.url === url);
        return record ? { record, check: checks[record.id] ?? null } : null;
    };

    const selectedInspector = (scene: Scene, doc: ExperienceSettingsV3) => {
        if (current.kind === 'node') {
            return (
                <NodeInspector
                    doc={doc}
                    index={index}
                    edit={edit}
                    canAddCamera={loaded}
                    onAddChild={() => {
                        const added = addNode(scene, index);
                        apply(added.scene, { kind: 'node', id: added.id });
                    }}
                    onAddCamera={() => {
                        if (!viewer) return;
                        const added = addCamera(scene, index, getViewPose(viewer, index));
                        apply(added.scene, { kind: 'element', type: 'camera', id: added.id });
                    }}
                    onDelete={() => apply(deleteNode(scene, index), { kind: 'scene' })}
                />
            );
        }
        if (current.kind === 'element' && current.type === 'camera') {
            return (
                <CameraInspector
                    doc={doc}
                    index={index}
                    edit={edit}
                    viewer={viewer}
                    onGoTo={() => (playing ? viewer?.setCamera(index) : editor?.lookThrough(index))}
                    onDelete={() => apply(deleteElement(scene, 'camera', index), { kind: 'scene' })}
                />
            );
        }
        if (current.kind === 'element') {
            return (
                <ElementInspector
                    doc={doc}
                    type={current.type}
                    index={index}
                    edit={edit}
                    source={sourceOf(doc, current.type, index)}
                    onCompression={(id, compression) => updateRecord(id, { compression })}
                    onDelete={() => apply(deleteElement(scene, current.type, index), { kind: 'scene' })}
                />
            );
        }
        return null;
    };

    // the selected node or element, removed, as from the Edit menu
    const deleteSelected = () => {
        if (!scene) return;
        if (current.kind === 'node') apply(deleteNode(scene, index), { kind: 'scene' });
        else if (current.kind === 'element') apply(deleteElement(scene, current.type, index), { kind: 'scene' });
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
                    null,
                    {
                        text: 'Close',
                        icon: 'close',
                        disabled: !opened,
                        title: 'Close, and go back to the start screen',
                        onSelect: onClose
                    },
                    folderHandle || !opened
                        ? {
                              text: 'Discard…',
                              icon: 'reset',
                              disabled: !session,
                              title: opened ? `Put ${opened.source.name} back as it was when you opened it` : undefined,
                              onSelect: () => void onDiscard()
                          }
                        : {
                              text: 'Download settings.json',
                              icon: 'download',
                              disabled: !doc || !!error || !dirty,
                              onSelect: onDownload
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
                        title: 'Delete the selected node or element',
                        onSelect: deleteSelected
                    }
                ]}
            />
        </>
    );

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
                        <Button
                            small
                            className="play"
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
                                            : returnTo
                                              ? `Reopen ${returnTo.name} with what has finished`
                                              : 'Back to the start screen'
                                    }
                                    onClick={() => {
                                        if (returnTo) {
                                            void reopenProject();
                                        } else {
                                            setConverting(false);
                                            enter({ page: 'start' });
                                        }
                                    }}
                                >
                                    {returnTo ? `Back to ${returnTo.name}` : 'Back'}
                                </Button>
                            </span>
                        )}
                        {opened && (
                            <span className="project">
                                <span className="kit-menu-divider" />
                                <span className="scene-name">
                                    {opened.source.name}
                                    {!folderHandle && dirty && ' •'}
                                </span>
                            </span>
                        )}
                    </MenuBar>
                )}

                {closing && opened && (
                    <Dialog
                        className="dialog"
                        title="Close"
                        icon="close"
                        footer={
                            <>
                                <Button onClick={cancelClosing}>Cancel</Button>
                                <Button
                                    variant={folderHandle ? 'primary' : undefined}
                                    onClick={() => void finishAndClose(closing)}
                                >
                                    {folderHandle ? 'Close' : "Don't download"}
                                </Button>
                                {!folderHandle && (
                                    <Button
                                        variant="primary"
                                        disabled={!!error}
                                        onClick={() => {
                                            onDownload();
                                            closeProject();
                                            enter(closing);
                                        }}
                                    >
                                        Download
                                    </Button>
                                )}
                            </>
                        }
                    >
                        {folderHandle ? (
                            <>
                                <p className="kit-dialog-message">{"Close with changes that aren't saved?"}</p>
                                <p className="kit-dialog-note">
                                    {`Your latest changes aren't valid, so ${opened.source.name}/settings.json has the version before them.`}
                                </p>
                                <p className="kit-dialog-error">{error}</p>
                            </>
                        ) : (
                            <>
                                <p className="kit-dialog-message">Download settings.json before closing?</p>
                                <p className="kit-dialog-note">
                                    {"A project opened from a url can't be saved: closing loses the changes."}
                                </p>
                                {error && <p className="kit-dialog-error">{`It can't be downloaded: ${error}`}</p>}
                            </>
                        )}
                    </Dialog>
                )}

                {discarding && opened && (
                    <Dialog
                        className="dialog"
                        title="Discard"
                        icon="reset"
                        footer={
                            <>
                                <Button
                                    onClick={() => {
                                        setDiscarding(null);
                                        restoreRoute();
                                    }}
                                >
                                    Cancel
                                </Button>
                                <Button variant="destructive" onClick={() => void discard()}>
                                    Discard
                                </Button>
                            </>
                        }
                    >
                        <p className="kit-dialog-message">{`Discard the changes to ${opened.source.name}?`}</p>
                        <p className="kit-dialog-note">
                            {session?.original === null
                                ? 'This experience is new: discarding removes its settings.json, and the project closes.'
                                : 'settings.json goes back to how it was when you opened the project, and the undo history goes.'}
                        </p>
                        {discarding.length > 0 && (
                            <>
                                <p className="kit-dialog-note">
                                    These files, which Studio put in the folder, are removed:
                                </p>
                                <ul className="discard-files">
                                    {discarding.map((f) => (
                                        <li key={f.name}>
                                            {f.name}
                                            <span className="muted">{` ${formatBytes(f.bytes)}`}</span>
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}
                    </Dialog>
                )}

                {message && (
                    <div className="message">
                        {message}
                        <Button small onClick={() => setMessage(null)}>
                            Dismiss
                        </Button>
                    </div>
                )}

                <main className="workspace">
                    {scene && doc && !playing && (
                        <Outliner
                            doc={doc}
                            ids={scene.ids}
                            selection={current}
                            onSelect={setSelection}
                            onAddNode={(parent) => {
                                const added = addNode(scene, parent);
                                apply(added.scene, { kind: 'node', id: added.id });
                            }}
                            onAddSplat={opened?.source.kind === 'folder' ? onAddSplat : undefined}
                            onAddCamera={
                                loaded && viewer
                                    ? (node) => {
                                          const added = addCamera(scene, node, getViewPose(viewer, node));
                                          apply(added.scene, { kind: 'element', type: 'camera', id: added.id });
                                      }
                                    : undefined
                            }
                            onRename={(target, name) => {
                                const i = indexOf(scene.ids, target);
                                if (i < 0) return;
                                if (target.kind === 'node') edit(['nodes', i, 'name'], name);
                                else if (target.kind === 'element') edit(['elements', target.type, i, 'name'], name);
                            }}
                            onDelete={(target) => {
                                const i = indexOf(scene.ids, target);
                                if (i < 0) return;
                                if (target.kind === 'node') apply(deleteNode(scene, i), { kind: 'scene' });
                                else if (target.kind === 'element')
                                    apply(deleteElement(scene, target.type, i), { kind: 'scene' });
                            }}
                            onMoveNode={(i, parent, before) => apply(moveNode(scene, i, parent, before))}
                            onMoveElement={(type, i, node) => apply(moveElement(scene, type, i, node))}
                        />
                    )}

                    <div className={emptyScene ? 'stage empty' : 'stage'}>
                        {converting ? (
                            <ConvertScreen onError={setMessage} returnTo={returnTo?.name ?? null} />
                        ) : opened && doc ? (
                            <ViewerView
                                source={opened.source}
                                initial={shownInitial ?? opened.document}
                                document={shown ?? doc}
                                playing={playing}
                                target={target}
                                tool={tool}
                                onSelect={onViewportSelect}
                                onCommit={onViewportCommit}
                                onViewer={onViewer}
                            />
                        ) : reopenTarget ? (
                            <div className="reopen">
                                <Panel island className="start-group">
                                    <PanelHeader icon="open" title={reopenTarget.name} />
                                    <div className="start-body">
                                        <p>Studio needs your permission to open this folder again.</p>
                                        <div className="welcome-actions">
                                            <Button variant="primary" onClick={() => onOpenRecent(reopenTarget)}>
                                                Reopen {reopenTarget.name}
                                            </Button>
                                            <Button onClick={() => enter({ page: 'start' })}>Start page</Button>
                                        </div>
                                    </div>
                                </Panel>
                            </div>
                        ) : (
                            <div className="welcome">
                                <h1 className="welcome-title">
                                    <Icon name="logo" size={32} />
                                    SuperSplat Studio
                                </h1>
                                <Panel island className="start-group experience-group">
                                    <PanelHeader icon="node-splat" title="Experience" />
                                    <div className="start-body">
                                        <p>
                                            A project folder: your PLY sources shown by proxies, and the experience
                                            built into build/.
                                        </p>
                                        <div className="welcome-actions">
                                            <Button icon="new" onClick={onNew}>
                                                New…
                                            </Button>
                                            <Button icon="open" onClick={onOpenFolder}>
                                                Open…
                                            </Button>
                                        </div>
                                    </div>
                                    {recent.length > 0 && (
                                        <div className="recent">
                                            <PanelSectionBar title="Recent" />
                                            {recent.map((f) => (
                                                <div key={f.id} className="recent-row">
                                                    <button
                                                        type="button"
                                                        className="recent-item"
                                                        onClick={() => onOpenRecent(f)}
                                                    >
                                                        <span>{f.name}</span>
                                                        <span className="muted">
                                                            {new Date(f.openedAt).toLocaleString()}
                                                        </span>
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="recent-remove"
                                                        data-tooltip={`Remove ${f.name} from the list (the folder stays)`}
                                                        aria-label={`Remove ${f.name} from the recent list`}
                                                        onClick={() => onForgetRecent(f)}
                                                    >
                                                        <Icon name="close" size={16} />
                                                    </button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </Panel>
                                <Panel island className="start-group convert-group">
                                    <PanelHeader icon="export" title="Convert" />
                                    <div className="start-body">
                                        <p>{`${ACCEPTED} files, to SOG or streamed SOG.`}</p>
                                        <div className="welcome-actions">
                                            <Button
                                                onClick={() => {
                                                    setMessage(null);
                                                    enter({ page: 'convert' });
                                                }}
                                            >
                                                Convert files…
                                            </Button>
                                        </div>
                                    </div>
                                    {unfinished.length > 0 && <PanelSectionBar title="Unfinished" />}
                                    {unfinished.map((saved) => (
                                        <div key={saved.snapshot.id} className="unfinished">
                                            <span>
                                                {`${saved.snapshot.input.name} → streamed SOG`}
                                                <span className="muted">{` in ${saved.workingDir.name}`}</span>
                                            </span>
                                            <Button small onClick={() => onResumeConversion(saved)}>
                                                Resume
                                            </Button>
                                            <Button
                                                small
                                                variant="destructive"
                                                onClick={() => onDiscardConversion(saved)}
                                            >
                                                Discard
                                            </Button>
                                        </div>
                                    ))}
                                </Panel>
                            </div>
                        )}
                        {emptyScene && !playing && (
                            <div className="empty-hint">
                                This experience has no splats yet. Add one with Add splat in the Scene Manager, or drop
                                a file here.
                            </div>
                        )}
                        {opened && doc && !playing && (
                            <Toolbar label="Tools" tooltipSide="top" className="bottom-toolbar">
                                <ToolbarButton
                                    icon="undo"
                                    label="Undo"
                                    title="Undo (⌘Z)"
                                    disabled={!store.canUndo}
                                    onClick={undo}
                                />
                                <ToolbarButton
                                    icon="redo"
                                    label="Redo"
                                    title="Redo (⇧⌘Z)"
                                    disabled={!store.canRedo}
                                    onClick={redo}
                                />
                                <ToolbarSeparator />
                                <ToolbarWell>
                                    <ToolbarTool
                                        icon={<Move />}
                                        label="Move"
                                        title="Move (W)"
                                        active={tool === 'translate'}
                                        onClick={() => setTool('translate')}
                                    />
                                    <ToolbarTool
                                        icon={<Rotate3d />}
                                        label="Rotate"
                                        title="Rotate (E)"
                                        active={tool === 'rotate'}
                                        onClick={() => setTool('rotate')}
                                    />
                                </ToolbarWell>
                                <ToolbarSeparator />
                                <ToolbarButton
                                    icon={<Play className="fill-current" />}
                                    label="Play"
                                    title="Play the experience as a visitor gets it, full screen"
                                    className="play"
                                    disabled={!loaded}
                                    onClick={() => setPlaying(true)}
                                />
                            </Toolbar>
                        )}
                    </div>

                    {doc && !playing && <aside className="inspector">{inspector()}</aside>}
                    {doc && !playing && (
                        <Toolbar vertical tooltipSide="left" label="Panels" className="right-toolbar">
                            {PANELS.map((p) => (
                                <ToolbarPanelButton
                                    key={p.id}
                                    icon={p.icon}
                                    label={p.label}
                                    active={current.kind === 'scene' && tab === p.id}
                                    onClick={() => {
                                        setSelection({ kind: 'scene' });
                                        setTab(p.id);
                                    }}
                                />
                            ))}
                        </Toolbar>
                    )}
                </main>

                {opened && doc && !playing && (
                    <StatusBar>
                        <span
                            className={error && !awaitingStart ? 'status invalid' : 'status valid'}
                            data-tooltip={error ?? undefined}
                            data-tooltip-side="top"
                        >
                            {proxying
                                ? `${proxying}…`
                                : awaitingStart
                                  ? 'Loading the splat…'
                                  : error
                                    ? `Invalid, not saved: ${error}`
                                    : !folderHandle
                                      ? 'Valid v3'
                                      : dirty
                                        ? 'Saving…'
                                        : 'Saved'}
                        </span>
                        <StatusSpacer />
                        {studio && (
                            <StatusButton
                                className="build"
                                active={unbuilt.length > 0}
                                disabled={!usedSources.length || !!proxying}
                                title={
                                    unbuilt.length
                                        ? `Compress ${unbuilt.map((r) => r.name).join(', ')} into the build folder`
                                        : 'Check the sources, and build any that have changed'
                                }
                                onClick={onBuild}
                            >
                                {unbuilt.length ? `Build ${unbuilt.length}` : 'Build'}
                            </StatusButton>
                        )}
                    </StatusBar>
                )}
            </div>
        </ClipboardBatch.Provider>
    );
};

export { App };
