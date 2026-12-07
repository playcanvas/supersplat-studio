import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import { validateSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, GsplatAsset } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { ArrowLeft, Download, Move, Play, Redo2, Rotate3d, RotateCcw, Square, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { ACCEPTED, discardConversion, queue, unfinishedConversions } from './convert/queue';
import type { ConvertItem, ConvertKind } from './convert/queue';
import type { SavedJob } from './convert/streamed-sog/job-persistence';
import { formatBytes } from './convert/streamed-sog/progress-model';
import type { Editor, EditorTarget, Tool, ViewportEdit } from './editor/editor';
import { BackgroundPanel } from './panels/background-panel';
import { CameraInspector } from './panels/camera-inspector';
import { ConvertScreen } from './panels/convert-screen';
import { ElementInspector } from './panels/element-inspector';
import { ImportDialog } from './panels/import-dialog';
import type { ImportChoice, ImportFile } from './panels/import-dialog';
import { LookPanel } from './panels/look-panel';
import { NewExperienceDialog } from './panels/new-experience-dialog';
import { NodeInspector } from './panels/node-inspector';
import { Outliner } from './panels/outliner';
import { entryBytes, removeEntry, writeText } from './scene/folder';
import { openFolder, openUrl } from './scene/load';
import type { OpenScene } from './scene/load';
import { copyIn, createExperience, pickSplats, splatFormat } from './scene/new';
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
import { addRecent, listRecent, removeRecent, requestAccess } from './scene/recent';
import type { RecentFolder } from './scene/recent';
import { useDocumentStore } from './scene/store';
import { Button } from './ui/button';
import { Tabs, TabsList, TabsTrigger } from './ui/tabs';
import { ViewerView } from './viewer-view';

type Tab = 'look' | 'background';

const TABS: { id: Tab; label: string }[] = [
    { id: 'look', label: 'Look' },
    { id: 'background', label: 'Background' }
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

// a keydown in a text field undoes the text, not the document
const typingIn = (target: EventTarget | null) =>
    target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type === 'text');

const App = () => {
    const store = useDocumentStore();
    const { scene, edit, reset, replace, undo, redo } = store;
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
    // asking before closing a project with changes that aren't written
    const [closing, setClosing] = useState(false);
    // asking before Discard, with what it removes
    const [discarding, setDiscarding] = useState<{ name: string; bytes: number }[] | null>(null);
    // the New experience dialog is open, with a splat chosen already when it comes from a conversion
    const [creating, setCreating] = useState<false | { splat?: FileSystemFileHandle }>(false);
    // converting files, the third place beside the start screen and a project
    const [converting, setConverting] = useState(false);
    const convertState = useSyncExternalStore(queue.subscribe, queue.getState);
    // streamed SOGs left unfinished, which the start screen offers to resume
    const [unfinished, setUnfinished] = useState<SavedJob[]>([]);

    const fail = useCallback((err: unknown) => setMessage((err as Error).message), []);

    useEffect(() => {
        listRecent().then(setRecent, () => setRecent([]));
    }, []);

    // Opens a scene. A folder project's session starts here, or carries on from the one that
    // closed it to convert
    const open = useCallback(
        (next: OpenScene, carried?: Session) => {
            setOpened(next);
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
                addRecent(next.source.handle).then(setRecent, (err: Error) =>
                    console.warn('Studio could not remember the folder:', err)
                );
            }
        },
        [reset]
    );

    const onOpenFolder = async () => {
        try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            open(await openFolder(handle));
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
            open(await openFolder(folder.handle));
        } catch (err) {
            // a folder that has gone, or lost its settings, leaves the list
            if ((err as Error).name === 'NotFoundError') {
                setRecent(await removeRecent(folder.handle));
                setMessage(`${folder.name} is no longer there`);
            } else {
                fail(err);
            }
        }
    };

    const onNew = () => {
        setMessage(null);
        setCreating({});
    };

    // the start screen lists unfinished conversions whenever it shows
    const onStart = !opened && !converting;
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
            void queue.resume(saved).catch(fail);
        } catch (err) {
            fail(err);
        }
    };

    const onDiscardConversion = async (saved: SavedJob) => {
        await discardConversion(saved);
        setUnfinished((jobs) => jobs.filter((job) => job.snapshot.id !== saved.snapshot.id));
    };

    // a finished conversion becomes an experience: a streamed SOG's folder is one already; a SOG
    // goes to the New experience dialog, chosen
    const onMakeExperience = async (item: ConvertItem) => {
        if (!item.result || !item.folder) return;
        try {
            if (item.kind === 'streamed') {
                const dir = await item.folder.getDirectoryHandle(item.result.name);
                setConverting(false);
                open(await createExperience(dir, null));
            } else {
                setCreating({ splat: await item.folder.getFileHandle(item.result.path) });
            }
        } catch (err) {
            fail(err);
        }
    };

    const onCreated = (created: OpenScene) => {
        setCreating(false);
        setConverting(false);
        open(created);
    };

    // the folder chosen for a new experience holds one already
    const onOpenExisting = async (handle: FileSystemDirectoryHandle) => {
        setCreating(false);
        setConverting(false);
        try {
            open(await openFolder(handle));
        } catch (err) {
            fail(err);
        }
    };

    const onCancelNew = useCallback(() => setCreating(false), []);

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
        hooks.studioOpenFolder = async (handle: FileSystemDirectoryHandle) => open(await openFolder(handle));
        hooks.studioNew = async (handle: FileSystemDirectoryHandle) => open(await createExperience(handle, null));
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
                    setClosing(false);
                    setDiscarding(null);
                }
                return;
            }
            // the New experience dialog handles its own keys
            if (creating) return;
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
    }, [undo, redo, playing, editor, closing, discarding, creating]);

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
        if (next && id) apply(next, { kind: 'node', id });
        if (skipped.length) {
            setMessage(`Studio can't add ${skipped.join(', ')}: only .ply, .sog, .spz and .lcc2 files`);
        }
    };

    // splats coming into the project go through the import dialog: as is, or converted
    const [importing, setImporting] = useState<ImportFile[] | null>(null);
    // a project closed to convert its imports, which reopens with the results
    const [returnTo, setReturnTo] = useState<{
        handle: FileSystemDirectoryHandle;
        name: string;
        /** The project's session, which carries on when it reopens. */
        session: Session;
        /** Files copied in to use as they are, added when it reopens. */
        asIs: GsplatAsset[];
        /** The conversions' queue items. */
        ids: string[];
    } | null>(null);

    const onAddSplat = async () => {
        try {
            const handles = await pickSplats();
            if (!handles.length) return;
            setImporting(await Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle }))));
        } catch (err) {
            fail(err);
        }
    };

    // The import dialog's choices. All as is: added in place. With conversions: the project's
    // changes are written and it closes, the files used as they are copied in, and the rest
    // converted into its folder; it reopens with all of them
    const onImport = async (choices: (ImportFile & { choice: ImportChoice })[]) => {
        setImporting(null);
        const source = opened?.source;
        if (source?.kind !== 'folder') return;
        const asIs = choices.filter((c) => c.choice === 'asis');
        const convert = choices.filter((c) => c.choice !== 'asis');
        if (!convert.length) {
            await addSplatFiles(asIs.map((c) => c.handle ?? c.file));
            return;
        }
        if (!(await flush())) {
            setMessage(`Fix this first, so the project can be written before converting: ${error}`);
            return;
        }
        try {
            const assets: GsplatAsset[] = [];
            for (const c of asIs) {
                const url = await copyIn(source.handle, c.handle ?? c.file);
                assets.push({ name: url.replace(/\.[^.]+$/, ''), url, format: splatFormat(url)! });
            }
            const carried: Session = {
                original: session?.original ?? null,
                created: [...(session?.created ?? []), ...assets.map((a) => a.url)]
            };
            const { ids } = queue.add(
                convert.map((c) => ({
                    file: c.file,
                    handle: c.handle,
                    kind: c.choice as ConvertKind,
                    folder: source.handle
                }))
            );
            setReturnTo({ handle: source.handle, name: source.name, session: carried, asIs: assets, ids });
            closeProject();
            setConverting(true);
            void queue.start().catch(fail);
        } catch (err) {
            fail(err);
        }
    };

    // The project back from converting, with what was imported: the files used as they are and the
    // conversions that finished, each on a node of its own. One left paused or failed is named, and
    // stays to resume from the start screen
    const reopenProject = async () => {
        const back = returnTo;
        if (!back) return;
        setReturnTo(null);
        const items = queue.getState().items.filter((item) => back.ids.includes(item.id));
        const results: GsplatAsset[] = items.flatMap((item) =>
            item.status === 'done' && item.result
                ? [
                      {
                          name: item.result.name,
                          url: item.result.path,
                          format: item.kind === 'streamed' ? ('streamed-sog' as const) : ('sog' as const)
                      }
                  ]
                : []
        );
        const unfinished = items.filter((item) => item.status !== 'done').map((item) => item.file.name);
        queue.removeAll(items.filter((item) => item.status !== 'paused').map((item) => item.id));
        try {
            const scene = await openFolder(back.handle);
            const added = [...back.asIs, ...results];
            let next: Scene = { doc: scene.document, ids: makeIds(scene.document) };
            for (const asset of added) next = addSplat(next, asset).scene;
            setConverting(false);
            // the results are Studio's too, for Close and Discard
            open(
                { ...scene, document: next.doc, unsaved: scene.unsaved || added.length > 0 },
                { ...back.session, created: [...back.session.created, ...results.map((r) => r.url.split('/')[0])] }
            );
            const parts = [
                added.length ? `Added ${added.length} ${added.length === 1 ? 'splat' : 'splats'} to ${back.name}` : '',
                unfinished.length
                    ? `${unfinished.join(', ')} didn't finish: resume from the start screen, then add with + Splat`
                    : ''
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
              : importing
                ? 'Finish importing first'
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
            setImporting(files);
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
    // counts closings, so a write scheduled before one never happens after it
    const closings = useRef(0);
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
        setClosing(false);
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
        // a development url's scene stays closed on reload
        if (location.search) history.replaceState(null, '', location.pathname);
    };

    // Closing a folder project writes what's left to write, then removes the files Studio put in
    // the folder that settings.json doesn't use: an import undone, or a splat deleted. Its last
    // changes, if they're invalid, aren't written: closing asks first
    const finishAndClose = async () => {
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
    };

    const onClose = () => {
        if (folderHandle ? !!error && doc !== saved : doc !== saved) setClosing(true);
        else void finishAndClose();
    };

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
        const was = session;
        if (!handle || !was) return;
        closeProject();
        try {
            await writing.current;
            if (was.original === null) await removeEntry(handle, 'settings.json');
            else await writeText(handle, 'settings.json', was.original);
            for (const name of new Set(was.created)) await removeEntry(handle, name);
            if (was.original !== null) open(await openFolder(handle));
            setMessage(`Discarded the changes to ${handle.name}`);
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
        return (
            <>
                <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="shrink-0 px-3 pt-3">
                    <TabsList className="w-full border border-border/70 bg-muted/70">
                        {TABS.map((t) => (
                            <TabsTrigger key={t.id} value={t.id} className="tab flex-1">
                                {t.label}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </Tabs>
                <div className="panel">
                    {tab === 'look' && <LookPanel doc={doc} edit={edit} />}
                    {tab === 'background' && <BackgroundPanel doc={doc} edit={edit} />}
                </div>
            </>
        );
    };

    // the inspector for a selected node or element, or null for the scene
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
                    onDelete={() => apply(deleteElement(scene, current.type, index), { kind: 'scene' })}
                />
            );
        }
        return null;
    };

    return (
        <div className="studio">
            {dragging && (
                <div className={dropRefusal ? 'drop-hint refused' : 'drop-hint'}>
                    {dropRefusal ?? (converting ? `Drop to convert: ${ACCEPTED}` : 'Drop to import splats')}
                </div>
            )}
            {playing && opened ? (
                // playing takes the whole window: only the way back to editing stays
                <header className="toolbar play-bar">
                    <span className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span className="size-2 animate-pulse rounded-full bg-primary" />
                        {`Playing ${opened.source.name}`}
                    </span>
                    <Button
                        size="sm"
                        className="play playing"
                        title="Stop, and go back to editing"
                        onClick={() => setPlaying(false)}
                    >
                        <Square className="fill-current" />
                        Stop
                    </Button>
                </header>
            ) : (
                <header className="toolbar">
                    <span className="title">SuperSplat Studio</span>
                    {converting && (
                        <span className="project">
                            <span className="scene-name">Convert</span>
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={convertState.running}
                                title={
                                    convertState.running
                                        ? 'Pause or cancel the conversion first'
                                        : returnTo
                                          ? `Reopen ${returnTo.name} with what has finished`
                                          : 'Back to the start screen'
                                }
                                onClick={() => (returnTo ? void reopenProject() : setConverting(false))}
                            >
                                <ArrowLeft />
                                {returnTo ? `Back to ${returnTo.name}` : 'Back'}
                            </Button>
                        </span>
                    )}
                    {opened && (
                        <span className="project">
                            <span className="scene-name">
                                {opened.source.name}
                                {!folderHandle && dirty && ' •'}
                            </span>
                            <Button
                                size="sm"
                                variant="ghost"
                                title="Close, and go back to the start screen"
                                onClick={onClose}
                            >
                                <X />
                                Close
                            </Button>
                        </span>
                    )}
                    {opened && (
                        <>
                            <span className="toolbar-gap" />
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={!store.canUndo}
                                title="Undo (⌘Z)"
                                onClick={undo}
                            >
                                <Undo2 />
                                Undo
                            </Button>
                            <Button
                                size="sm"
                                variant="ghost"
                                disabled={!store.canRedo}
                                title="Redo (⇧⌘Z)"
                                onClick={redo}
                            >
                                <Redo2 />
                                Redo
                            </Button>
                            {folderHandle ? (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={!session}
                                    title={`Put ${opened.source.name} back as it was when you opened it`}
                                    onClick={onDiscard}
                                >
                                    <RotateCcw />
                                    Discard…
                                </Button>
                            ) : (
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={!doc || !!error || !dirty}
                                    onClick={onDownload}
                                >
                                    <Download />
                                    Download settings.json
                                </Button>
                            )}
                            <span className="spacer" />
                            {doc && (
                                <div className="mode-tools">
                                    <div className="flex rounded-md border border-border/70 bg-muted/70 p-0.5">
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className={tool === 'translate' ? 'tool active' : 'tool'}
                                            title="Move (W)"
                                            onClick={() => setTool('translate')}
                                        >
                                            <Move />
                                            Move
                                        </Button>
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className={tool === 'rotate' ? 'tool active' : 'tool'}
                                            title="Rotate (E)"
                                            onClick={() => setTool('rotate')}
                                        >
                                            <Rotate3d />
                                            Rotate
                                        </Button>
                                    </div>
                                    <Button
                                        size="sm"
                                        className="play"
                                        disabled={!loaded}
                                        title="Play the experience as a visitor gets it, full screen"
                                        onClick={() => setPlaying(true)}
                                    >
                                        <Play className="fill-current" />
                                        Play
                                    </Button>
                                </div>
                            )}
                            <span className="spacer" />
                            {doc && (
                                <span className={error ? 'status invalid' : 'status valid'} title={error ?? undefined}>
                                    {error
                                        ? `Invalid, not saved: ${error}`
                                        : !folderHandle
                                          ? 'Valid v3'
                                          : dirty
                                            ? 'Saving…'
                                            : 'Saved'}
                                </span>
                            )}
                        </>
                    )}
                </header>
            )}

            {importing && opened && (
                <ImportDialog
                    files={importing}
                    project={opened.source.name}
                    onImport={onImport}
                    onCancel={() => setImporting(null)}
                />
            )}

            {creating && (
                <NewExperienceDialog
                    onCreate={onCreated}
                    onOpenExisting={onOpenExisting}
                    onCancel={onCancelNew}
                    initialSplat={creating.splat}
                />
            )}

            {closing && opened && (
                <div className="dialog-backdrop">
                    <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="close-title">
                        {folderHandle ? (
                            <>
                                <h2 id="close-title">{"Close with changes that aren't saved?"}</h2>
                                <p className="muted">
                                    {`Your latest changes aren't valid, so ${opened.source.name}/settings.json has the version before them.`}
                                </p>
                                <p className="dialog-error">{error}</p>
                            </>
                        ) : (
                            <>
                                <h2 id="close-title">Download settings.json before closing?</h2>
                                <p className="muted">
                                    {"A project opened from a url can't be saved: closing loses the changes."}
                                </p>
                                {error && <p className="dialog-error">{`It can't be downloaded: ${error}`}</p>}
                            </>
                        )}
                        <div className="dialog-actions">
                            <Button size="sm" variant="outline" onClick={() => setClosing(false)}>
                                Cancel
                            </Button>
                            <Button
                                size="sm"
                                variant="outline"
                                className={folderHandle ? 'primary' : undefined}
                                onClick={() => void finishAndClose()}
                            >
                                {folderHandle ? 'Close' : "Don't download"}
                            </Button>
                            {!folderHandle && (
                                <Button
                                    size="sm"
                                    className="primary"
                                    disabled={!!error}
                                    onClick={() => {
                                        onDownload();
                                        closeProject();
                                    }}
                                >
                                    Download
                                </Button>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {discarding && opened && (
                <div className="dialog-backdrop">
                    <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="discard-title">
                        <h2 id="discard-title">{`Discard the changes to ${opened.source.name}?`}</h2>
                        <p className="muted">
                            {session?.original === null
                                ? 'This experience is new: discarding removes its settings.json, and the project closes.'
                                : 'settings.json goes back to how it was when you opened the project, and the undo history goes.'}
                        </p>
                        {discarding.length > 0 && (
                            <>
                                <p className="muted">These files, which Studio put in the folder, are removed:</p>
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
                        <div className="dialog-actions">
                            <Button size="sm" variant="outline" onClick={() => setDiscarding(null)}>
                                Cancel
                            </Button>
                            <Button size="sm" className="primary" onClick={() => void discard()}>
                                Discard
                            </Button>
                        </div>
                    </div>
                </div>
            )}

            {message && (
                <div className="message">
                    {message}
                    <Button size="sm" variant="link" className="link h-auto p-0" onClick={() => setMessage(null)}>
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

                <div className="stage">
                    {converting ? (
                        <ConvertScreen
                            onMakeExperience={onMakeExperience}
                            onError={setMessage}
                            returnTo={returnTo?.name ?? null}
                        />
                    ) : opened && doc ? (
                        <ViewerView
                            source={opened.source}
                            initial={opened.document}
                            document={doc}
                            playing={playing}
                            target={target}
                            tool={tool}
                            onSelect={onViewportSelect}
                            onCommit={onViewportCommit}
                            onViewer={onViewer}
                        />
                    ) : (
                        <div className="welcome">
                            <h1>SuperSplat Studio</h1>
                            <p>
                                Open a scene folder (a settings.json, v1, v2 or v3, and the files it uses), or start a
                                new experience from a splat.
                            </p>
                            <div className="welcome-actions">
                                <Button size="sm" variant="outline" onClick={onOpenFolder}>
                                    Open folder…
                                </Button>
                                <Button size="sm" variant="outline" onClick={onNew}>
                                    New experience…
                                </Button>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                        setMessage(null);
                                        setConverting(true);
                                    }}
                                >
                                    Convert files…
                                </Button>
                            </div>
                            {unfinished.map((saved) => (
                                <div key={saved.snapshot.id} className="unfinished">
                                    <span>
                                        {`Unfinished conversion: ${saved.snapshot.input.name} → streamed SOG`}
                                        <span className="muted">{` in ${saved.workingDir.name}`}</span>
                                    </span>
                                    <Button size="sm" variant="outline" onClick={() => onResumeConversion(saved)}>
                                        Resume
                                    </Button>
                                    <Button
                                        size="sm"
                                        variant="link"
                                        className="link h-auto p-0"
                                        onClick={() => onDiscardConversion(saved)}
                                    >
                                        Discard
                                    </Button>
                                </div>
                            ))}
                            {recent.length > 0 && (
                                <div className="recent">
                                    <h3>Recent</h3>
                                    {recent.map((f) => (
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            key={`${f.name}-${f.openedAt}`}
                                            className="recent-item h-auto"
                                            onClick={() => onOpenRecent(f)}
                                        >
                                            <span>{f.name}</span>
                                            <span className="muted">{new Date(f.openedAt).toLocaleString()}</span>
                                        </Button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {doc && !playing && <aside className="inspector">{inspector()}</aside>}
            </main>
        </div>
    );
};

export { App };
