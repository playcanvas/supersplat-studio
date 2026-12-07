import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import { validateSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, GsplatAsset } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { ACCEPTED, discardConversion, queue, unfinishedConversions } from './convert/queue';
import type { ConvertItem, ConvertKind } from './convert/queue';
import type { SavedJob } from './convert/streamed-sog/job-persistence';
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
import { writeText } from './scene/folder';
import { openFolder, openUrl } from './scene/load';
import type { OpenScene } from './scene/load';
import { copyIn, createExperience, pickSplats, splatFormat } from './scene/new';
import { addCamera, addNode, addSplat, deleteElement, deleteNode, indexOf, makeIds, setParent } from './scene/ops';
import type { Scene, Selection } from './scene/ops';
import { addRecent, listRecent, removeRecent, requestAccess } from './scene/recent';
import type { RecentFolder } from './scene/recent';
import { useDocumentStore } from './scene/store';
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
    const [saved, setSaved] = useState<ExperienceSettingsV3 | null>(null);
    const [selection, setSelection] = useState<Selection>({ kind: 'scene' });
    const [tab, setTab] = useState<Tab>('look');
    const [viewer, setViewer] = useState<ViewerHandle | null>(null);
    const [editor, setEditor] = useState<Editor | null>(null);
    // playing the experience, rather than editing it
    const [playing, setPlaying] = useState(false);
    const [tool, setTool] = useState<Tool>('translate');
    const [message, setMessage] = useState<string | null>(null);
    const [recent, setRecent] = useState<RecentFolder[]>([]);
    // asking whether to save before closing a project with unsaved changes
    const [closing, setClosing] = useState(false);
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

    const open = useCallback(
        (next: OpenScene) => {
            setOpened(next);
            setPlaying(false);
            reset(next.document);
            setSelection({ kind: 'scene' });
            setSaved(next.loadedVersion === 3 && !next.unsaved ? next.document : null);
            setMessage(
                next.unsaved
                    ? 'New experience. Save writes its settings.json.'
                    : next.loadedVersion === 3
                      ? null
                      : `Migrated from v${next.loadedVersion}. Saving writes v3, which released viewers can't read yet.`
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
        };
        run();
        const loaded = viewer.events.on('loaded:changed', run);
        return () => loaded.off();
    }, [viewer, opened, replace]);

    // undo and redo from the keyboard, and while editing: W move, E rotate, F frame the selection
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            // the close dialog takes the keyboard: Escape cancels it
            if (closing) {
                if (e.key === 'Escape') setClosing(false);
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
    }, [undo, redo, playing, editor, closing, creating]);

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

    // The import dialog's choices. All as is: added in place. With conversions: the project is
    // saved and closed, the files used as they are copied in, and the rest converted into its
    // folder; it reopens with all of them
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
        if (dirty && !(await onSave())) return;
        try {
            const assets: GsplatAsset[] = [];
            for (const c of asIs) {
                const url = await copyIn(source.handle, c.handle ?? c.file);
                assets.push({ name: url.replace(/\.[^.]+$/, ''), url, format: splatFormat(url)! });
            }
            const { ids } = queue.add(
                convert.map((c) => ({
                    file: c.file,
                    handle: c.handle,
                    kind: c.choice as ConvertKind,
                    folder: source.handle
                }))
            );
            setReturnTo({ handle: source.handle, name: source.name, asIs: assets, ids });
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
            open({ ...scene, document: next.doc, unsaved: scene.unsaved || added.length > 0 });
            const parts = [
                added.length ? `Added ${added.length} ${added.length === 1 ? 'splat' : 'splats'} to ${back.name}` : '',
                unfinished.length ? `${unfinished.join(', ')} didn't finish: resume from the start screen, then add with + Splat` : ''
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

    const error = useMemo(() => (doc ? validate(doc) : null), [doc]);
    const dirty = doc !== saved;

    // Saves the document; false if it wasn't (invalid, declined or failed)
    const onSave = async () => {
        if (!opened || !doc || error) return false;
        try {
            const text = serialize(doc);
            if (opened.source.kind === 'folder') {
                if (opened.loadedVersion !== 3 && !saved) {
                    const replace = window.confirm(
                        `Replace ${opened.source.name}/settings.json (v${opened.loadedVersion}) with v3? Released viewers can't read v3 yet.`
                    );
                    if (!replace) return false;
                }
                await writeText(opened.source.handle, 'settings.json', text);
                setMessage(`Saved ${opened.source.name}/settings.json`);
            } else {
                download('settings.json', text);
                setMessage('Downloaded settings.json');
            }
            setSaved(doc);
            return true;
        } catch (err) {
            fail(err);
            return false;
        }
    };

    // Back to the start screen, where another project is opened or started
    const closeProject = () => {
        setClosing(false);
        setOpened(null);
        // the viewport unmounts with its viewer, which is destroyed
        setViewer(null);
        setEditor(null);
        reset(null);
        setSaved(null);
        setSelection({ kind: 'scene' });
        setPlaying(false);
        setMessage(null);
        // a development url's scene stays closed on reload
        if (location.search) history.replaceState(null, '', location.pathname);
    };

    const onClose = () => {
        if (dirty) setClosing(true);
        else closeProject();
    };

    // leaving the page with unsaved changes asks first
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
                <nav className="tabs">
                    {TABS.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            className={t.id === tab ? 'tab active' : 'tab'}
                            onClick={() => setTab(t.id)}
                        >
                            {t.label}
                        </button>
                    ))}
                </nav>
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
                    onParent={(parent) => apply(setParent(scene, index, parent))}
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
            <header className="toolbar">
                <span className="title">SuperSplat Studio</span>
                {converting && (
                    <span className="project">
                        <span className="scene-name">Convert</span>
                        <button
                            type="button"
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
                            {returnTo ? `Back to ${returnTo.name}` : 'Back'}
                        </button>
                    </span>
                )}
                {opened && (
                    <span className="project">
                        <span className="scene-name">
                            {opened.source.name}
                            {dirty && ' •'}
                        </span>
                        <button type="button" title="Close, and go back to the start screen" onClick={onClose}>
                            Close
                        </button>
                    </span>
                )}
                {opened && <span className="toolbar-gap" />}
                {opened && (
                    <>
                        <button type="button" disabled={playing || !store.canUndo} title="Undo (⌘Z)" onClick={undo}>
                            Undo
                        </button>
                        <button type="button" disabled={playing || !store.canRedo} title="Redo (⇧⌘Z)" onClick={redo}>
                            Redo
                        </button>
                        <button type="button" disabled={!doc || !!error || !dirty} onClick={onSave}>
                            {opened?.source.kind === 'url' ? 'Download settings.json' : 'Save'}
                        </button>
                        <span className="spacer" />
                        {doc && (
                            <div className="mode-tools">
                                <button
                                    type="button"
                                    className={tool === 'translate' ? 'tool active' : 'tool'}
                                    disabled={playing}
                                    title="Move (W)"
                                    onClick={() => setTool('translate')}
                                >
                                    Move
                                </button>
                                <button
                                    type="button"
                                    className={tool === 'rotate' ? 'tool active' : 'tool'}
                                    disabled={playing}
                                    title="Rotate (E)"
                                    onClick={() => setTool('rotate')}
                                >
                                    Rotate
                                </button>
                                <button
                                    type="button"
                                    className={playing ? 'play playing' : 'play'}
                                    disabled={!loaded}
                                    title={
                                        playing
                                            ? 'Stop, and go back to editing'
                                            : 'Play the experience as a visitor gets it'
                                    }
                                    onClick={() => setPlaying(!playing)}
                                >
                                    {playing ? '■ Stop' : '▶ Play'}
                                </button>
                            </div>
                        )}
                        <span className="spacer" />
                        {doc && (
                            <span className={error ? 'status invalid' : 'status valid'} title={error ?? undefined}>
                                {error ? `Invalid: ${error}` : 'Valid v3'}
                            </span>
                        )}
                    </>
                )}
            </header>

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
                        <h2 id="close-title">Save changes to {opened.source.name}?</h2>
                        <p className="muted">Closing without saving loses them.</p>
                        {error && <p className="dialog-error">{`This document can't be saved: ${error}`}</p>}
                        <div className="dialog-actions">
                            <button type="button" onClick={() => setClosing(false)}>
                                Cancel
                            </button>
                            <button type="button" onClick={closeProject}>
                                {"Don't save"}
                            </button>
                            <button
                                type="button"
                                className="primary"
                                disabled={!!error}
                                onClick={async () => {
                                    if (await onSave()) closeProject();
                                    else setClosing(false);
                                }}
                            >
                                {opened.source.kind === 'url' ? 'Download' : 'Save'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {message && (
                <div className="message">
                    {message}
                    <button type="button" className="link" onClick={() => setMessage(null)}>
                        Dismiss
                    </button>
                </div>
            )}

            <main className="workspace">
                {scene && doc && (
                    <Outliner
                        doc={doc}
                        ids={scene.ids}
                        selection={current}
                        onSelect={setSelection}
                        onAddNode={() => {
                            const added = addNode(scene, -1);
                            apply(added.scene, { kind: 'node', id: added.id });
                        }}
                        onAddSplat={opened?.source.kind === 'folder' && !playing ? onAddSplat : undefined}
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
                                <button type="button" onClick={onOpenFolder}>
                                    Open folder…
                                </button>
                                <button type="button" onClick={onNew}>
                                    New experience…
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setMessage(null);
                                        setConverting(true);
                                    }}
                                >
                                    Convert files…
                                </button>
                            </div>
                            {unfinished.map((saved) => (
                                <div key={saved.snapshot.id} className="unfinished">
                                    <span>
                                        {`Unfinished conversion: ${saved.snapshot.input.name} → streamed SOG`}
                                        <span className="muted">{` in ${saved.workingDir.name}`}</span>
                                    </span>
                                    <button type="button" onClick={() => onResumeConversion(saved)}>
                                        Resume
                                    </button>
                                    <button type="button" className="link" onClick={() => onDiscardConversion(saved)}>
                                        Discard
                                    </button>
                                </div>
                            ))}
                            {recent.length > 0 && (
                                <div className="recent">
                                    <h3>Recent</h3>
                                    {recent.map((f) => (
                                        <button
                                            key={`${f.name}-${f.openedAt}`}
                                            type="button"
                                            className="recent-item"
                                            onClick={() => onOpenRecent(f)}
                                        >
                                            <span>{f.name}</span>
                                            <span className="muted">{new Date(f.openedAt).toLocaleString()}</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {doc && (
                    <aside className="inspector">
                        {/* edits wait while the experience plays */}
                        <fieldset className="inspector-fields" disabled={playing}>
                            {inspector()}
                        </fieldset>
                    </aside>
                )}
            </main>
        </div>
    );
};

export { App };
