import { setEditLook, setMode, setPlayingEffects } from '@playcanvas/supersplat-viewer/authoring';
import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { createViewer } from '@playcanvas/supersplat-viewer/viewer';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { useEffect, useRef, useState } from 'react';
import '@playcanvas/supersplat-viewer/viewer.css';

import { Editor } from './editor/editor';
import type { AnnotationPlace, EditorTarget, Picked, PlaceTarget, Shown, Tool, ViewportEdit } from './editor/editor';
import type { ProjectSource } from './scene/project';

type ViewerViewProps = {
    source: ProjectSource;
    /** The document as opened, which the viewer is created with. */
    initial: ExperienceSettingsV3;
    /** The document as edited. */
    document: ExperienceSettingsV3;
    /** Whether the experience plays, rather than being edited. */
    playing: boolean;
    /** What the transform gizmo is on. */
    target: EditorTarget | null;
    /** The transform tool, or none. */
    tool: Tool | null;
    onSelect: (target: Picked | null) => void;
    onCommit: (edit: ViewportEdit) => void;
    /** Place was armed on a volume or one of its shapes, or ended (null). */
    onPlacing?: (placing: PlaceTarget | null) => void;
    /** Placing an annotation was armed, or ended (null). */
    onPlacingAnnotation?: (placing: AnnotationPlace | null) => void;
    /** The selected annotation, whose panel shows by its hotspot while editing, or null. */
    annotation: number | null;
    /** A hotspot clicked while editing chose this annotation. */
    onSelectAnnotation: (annotation: number) => void;
    /** A camera key's frustum clicked: the timeline goes to it. */
    onSeek: (animation: number, time: number) => void;
    /** What the view shows, by kind. */
    shown: Shown;
    /** The nodes hidden in the view, with what's under them. */
    hidden: readonly number[];
    /** Whether the view shows the scene with no widgets, as a visitor sees it. */
    preview: boolean;
    /** The effects that play while editing (those moving over time, a wind), or null for all. */
    playingEffects: readonly number[] | null;
    /** The look the view shows while editing, the Look tab's as it edits one; null for the camera's. */
    look: number | null;
    onViewer?: (viewer: ViewerHandle | null, editor: Editor | null) => void;
};

/**
 * The viewport: the viewer, showing the document. The viewer is created once per open scene with
 * the document as its settings, and every edit after that goes to `applySettings`, the path
 * loading takes too. While editing, Studio's editor places the view and draws its widgets with the
 * viewer's engine; playing, the viewer runs the experience as a visitor gets it.
 */
const ViewerView = ({
    source,
    initial,
    document,
    playing,
    target,
    tool,
    onSelect,
    onCommit,
    onPlacing,
    onPlacingAnnotation,
    annotation,
    onSelectAnnotation,
    onSeek,
    shown,
    hidden,
    preview,
    playingEffects,
    look,
    onViewer
}: ViewerViewProps) => {
    const container = useRef<HTMLDivElement>(null);
    const [viewer, setViewer] = useState<ViewerHandle | null>(null);
    const [editor, setEditor] = useState<Editor | null>(null);
    const [error, setError] = useState<string | null>(null);
    // the document the viewer was created with or last given
    const applied = useRef<ExperienceSettingsV3 | null>(null);
    // the editor in use: the render that replaces a viewer still holds the one destroyed with it
    const live = useRef<Editor | null>(null);
    // the latest callbacks, for the editor made once per viewer
    const callbacks = useRef({ onSelect, onCommit, onPlacing, onPlacingAnnotation, onSelectAnnotation, onSeek });
    useEffect(() => {
        callbacks.current = { onSelect, onCommit, onPlacing, onPlacingAnnotation, onSelectAnnotation, onSeek };
    }, [onSelect, onCommit, onPlacing, onPlacingAnnotation, onSelectAnnotation, onSeek]);

    // one viewer per open scene. It reads the document's relative asset urls through the scene's
    // base: a folder's are served by Studio's service worker
    useEffect(() => {
        let cancelled = false;
        let handle: ViewerHandle | null = null;
        let made: Editor | null = null;
        applied.current = initial;
        createViewer({
            container: container.current!,
            settings: initial,
            // inline settings: relative asset urls resolve in the folder (or served directory),
            // under the document's own baseUrl as when the settings are fetched
            baseUrl: new URL(initial.baseUrl ?? '.', source.base).href,
            onInfo: false
        }).then(
            (created) => {
                if (cancelled) {
                    created.destroy();
                    return;
                }
                handle = created;
                // editing from the start: nothing plays until Play
                setMode(created, 'edit');
                made = new Editor(created, {
                    select: (t) => callbacks.current.onSelect(t),
                    commit: (e) => callbacks.current.onCommit(e),
                    placing: (placing) => callbacks.current.onPlacing?.(placing),
                    placingAnnotation: (placing) => callbacks.current.onPlacingAnnotation?.(placing),
                    seek: (animation, time) => callbacks.current.onSeek(animation, time)
                });
                live.current = made;
                setViewer(created);
                setEditor(made);
                setError(null);
            },
            (err: Error) => {
                if (!cancelled) setError(err.message);
            }
        );
        return () => {
            cancelled = true;
            live.current = null;
            made?.destroy();
            handle?.destroy();
            setViewer(null);
            setEditor(null);
        };
    }, [source, initial]);

    useEffect(() => onViewer?.(viewer, editor), [viewer, editor, onViewer]);

    // every edit after creation, to the viewer in use (not one destroyed in this render)
    useEffect(() => {
        if (!viewer || editor !== live.current || applied.current === document) return;
        applied.current = document;
        viewer.applySettings(document);
    }, [viewer, editor, document]);

    useEffect(() => {
        if (editor === live.current) editor?.setDocument(document);
    }, [editor, document]);
    useEffect(() => {
        if (editor === live.current) editor?.setSelection(target);
    }, [editor, target]);
    useEffect(() => {
        if (editor === live.current) editor?.setTool(tool);
    }, [editor, tool]);
    useEffect(() => {
        if (editor === live.current) editor?.setShown(shown);
    }, [editor, shown]);
    // a list Studio makes anew as it renders, so compared by what it holds; after the document,
    // whose nodes they name
    const hiddenKey = hidden.join();
    useEffect(() => {
        if (editor === live.current) editor?.setHidden(hiddenKey ? hiddenKey.split(',').map(Number) : []);
    }, [editor, hiddenKey, document]);
    useEffect(() => {
        if (editor === live.current) editor?.setVisitorView(preview);
    }, [editor, preview]);
    // a list Studio makes anew as it renders, so compared by what it holds
    const playingKey = playingEffects?.join() ?? 'all';
    useEffect(() => {
        if (viewer) setPlayingEffects(viewer, playingKey === 'all' ? null : playingKey ? playingKey.split(',').map(Number) : []);
    }, [viewer, playingKey]);

    useEffect(() => {
        if (viewer) setEditLook(viewer, look);
    }, [viewer, look]);

    // play starts the experience over; stop comes back to editing where it was left
    useEffect(() => {
        if (!viewer || !editor) return;
        setMode(viewer, playing ? 'play' : 'edit');
        editor.setEditing(!playing);
    }, [viewer, editor, playing]);

    // While editing, the selected annotation's panel shows by its hotspot, and a hotspot clicked
    // selects its annotation (a click elsewhere selects in the editor). Playing, the visitor's
    // choice is the viewer's own. After the mode and the document, which clear the viewer's choice
    useEffect(() => {
        if (!viewer || playing || viewer.state.selectedAnnotation === annotation) return;
        if (annotation === null || annotation < viewer.annotations.length) viewer.selectAnnotation(annotation);
    }, [viewer, playing, annotation, document]);
    useEffect(() => {
        if (!viewer || playing) return;
        const handle = viewer.events.on('selectedAnnotation:changed', (value: number | null) => {
            if (value !== null) callbacks.current.onSelectAnnotation(value);
        });
        return () => handle.off();
    }, [viewer, playing]);

    return (
        <div className={playing ? 'viewer-view playing' : 'viewer-view'}>
            <div className="viewer-container" ref={container} />
            {error && <div className="viewer-error">{error}</div>}
        </div>
    );
};

export { ViewerView };
