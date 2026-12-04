import { validateSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { BackgroundPanel } from './panels/background-panel';
import { CamerasPanel } from './panels/cameras-panel';
import { LookPanel } from './panels/look-panel';
import { NodesPanel } from './panels/nodes-panel';
import { setIn } from './scene/edit';
import type { Path } from './scene/edit';
import { writeText } from './scene/folder';
import { openFolder, openUrl } from './scene/load';
import type { OpenScene } from './scene/load';
import { ViewerView } from './viewer-view';

type Tab = 'look' | 'background' | 'cameras' | 'nodes';

const TABS: { id: Tab; label: string }[] = [
    { id: 'look', label: 'Look' },
    { id: 'background', label: 'Background' },
    { id: 'cameras', label: 'Cameras' },
    { id: 'nodes', label: 'Nodes' }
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

const App = () => {
    const [scene, setScene] = useState<OpenScene | null>(null);
    const [doc, setDoc] = useState<ExperienceSettingsV3 | null>(null);
    const [saved, setSaved] = useState<ExperienceSettingsV3 | null>(null);
    const [tab, setTab] = useState<Tab>('look');
    const [viewer, setViewer] = useState<ViewerHandle | null>(null);
    const [message, setMessage] = useState<string | null>(null);

    const open = useCallback((opened: OpenScene) => {
        setScene(opened);
        setDoc(opened.document);
        setSaved(opened.loadedVersion === 3 ? opened.document : null);
        setMessage(
            opened.loadedVersion === 3
                ? null
                : `Migrated from v${opened.loadedVersion}. Saving writes v3, which released viewers can't read yet.`
        );
    }, []);

    const fail = (err: unknown) => setMessage((err as Error).message);

    const onOpenFolder = async () => {
        try {
            const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
            open(await openFolder(handle));
        } catch (err) {
            if ((err as Error).name !== 'AbortError') fail(err);
        }
    };

    // development: ?scene=<served folder>/&content=<splat file, for v1 and v2 settings>
    useEffect(() => {
        const params = new URLSearchParams(location.search);
        const base = params.get('scene');
        if (base) openUrl(base, params.get('content') ?? undefined).then(open, fail);
    }, [open]);

    // a development hook, for opening a folder without the picker (such as one in the origin's
    // private file system)
    useEffect(() => {
        if (!import.meta.env.DEV) return;
        const hooks = window as unknown as Record<string, unknown>;
        hooks.studioOpenFolder = async (handle: FileSystemDirectoryHandle) => open(await openFolder(handle));
        hooks.studioDocument = () => doc;
        hooks.studioViewer = () => viewer;
    }, [open, doc, viewer]);

    // A v1 or v2 scene is migrated again once the splat loads, with its bounds: they give it the
    // camera and animation the v2 viewer made up, so what Studio edits and saves replays as v2
    // did. The viewer takes the completed document and starts its animation, as on load
    useEffect(() => {
        const complete = scene?.complete;
        if (!viewer || !complete) return;
        let done = false;
        const run = () => {
            const bounds = viewer.sceneBounds;
            if (done || !bounds || !viewer.state.loaded) return;
            done = true;
            const completed = complete(bounds);
            viewer.applySettings(completed);
            for (const index of completed.start?.animations ?? []) viewer.playAnimation(index);
            setDoc(completed);
        };
        run();
        const loaded = viewer.events.on('loaded:changed', run);
        return () => loaded.off();
    }, [viewer, scene]);

    const edit = useCallback((path: Path, value: unknown) => {
        setDoc((current) => (current ? setIn(current, path, value) : current));
    }, []);

    const error = useMemo(() => (doc ? validate(doc) : null), [doc]);
    const dirty = doc !== saved;

    const onSave = async () => {
        if (!scene || !doc || error) return;
        try {
            const text = serialize(doc);
            if (scene.source.kind === 'folder') {
                if (scene.loadedVersion !== 3 && !saved) {
                    const replace = window.confirm(
                        `Replace ${scene.source.name}/settings.json (v${scene.loadedVersion}) with v3? Released viewers can't read v3 yet.`
                    );
                    if (!replace) return;
                }
                await writeText(scene.source.handle, 'settings.json', text);
                setMessage(`Saved ${scene.source.name}/settings.json`);
            } else {
                download('settings.json', text);
                setMessage('Downloaded settings.json');
            }
            setSaved(doc);
        } catch (err) {
            fail(err);
        }
    };

    return (
        <div className="studio">
            <header className="toolbar">
                <span className="title">SuperSplat Studio</span>
                <button type="button" onClick={onOpenFolder}>
                    Open folder…
                </button>
                <button type="button" disabled={!doc || !!error || !dirty} onClick={onSave}>
                    {scene?.source.kind === 'url' ? 'Download settings.json' : 'Save'}
                </button>
                {scene && (
                    <span className="scene-name">
                        {scene.source.name}
                        {dirty && ' •'}
                    </span>
                )}
                <span className="spacer" />
                {doc && (
                    <span className={error ? 'status invalid' : 'status valid'} title={error ?? undefined}>
                        {error ? `Invalid: ${error}` : 'Valid v3'}
                    </span>
                )}
            </header>

            {message && (
                <div className="message">
                    {message}
                    <button type="button" className="link" onClick={() => setMessage(null)}>
                        Dismiss
                    </button>
                </div>
            )}

            <main className="workspace">
                <div className="stage">
                    {scene && doc ? (
                        <ViewerView
                            source={scene.source}
                            initial={scene.document}
                            document={doc}
                            onViewer={setViewer}
                        />
                    ) : (
                        <div className="welcome">
                            <h1>SuperSplat Studio</h1>
                            <p>Open a scene folder: a settings.json (v1, v2 or v3) and the files it uses.</p>
                            <button type="button" onClick={onOpenFolder}>
                                Open folder…
                            </button>
                        </div>
                    )}
                </div>

                {doc && (
                    <aside className="inspector">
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
                            {tab === 'cameras' && <CamerasPanel doc={doc} edit={edit} viewer={viewer} />}
                            {tab === 'nodes' && <NodesPanel doc={doc} edit={edit} />}
                        </div>
                    </aside>
                )}
            </main>
        </div>
    );
};

export { App };
