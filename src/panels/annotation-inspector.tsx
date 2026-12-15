import type { Annotation, ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { ANNOTATION_LIMITS, isLocked } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import type { Editor } from '../editor/editor';
import type { Path } from '../scene/edit';
import { elementLabel } from '../scene/names';
import { cameraPoseIn, ownCamera } from '../scene/ops';
import type { Scene } from '../scene/ops';
import { ActionRow, Button, PanelSection, PropertyRow, SelectRow, TextRow } from '../ui-kit';

import { KIND_ICONS } from './outliner';
import { WhenRows } from './when-rows';

type Point = [number, number, number];

type AnnotationInspectorProps = {
    scene: Scene;
    index: number;
    edit: (path: Path, value: unknown) => void;
    /** A structural edit: a camera of its own. */
    apply: (result: Scene) => void;
    /** The document with its "Opens when" rows changed, as one edit. */
    onChange: (doc: ExperienceSettingsV3) => void;
    /** The editor, once the scene has loaded, to place it and look from its view. */
    editor: Editor | null;
    /** Whether placing is armed on it. */
    placing: boolean;
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

// Where an annotation is seen from, with the eye at `eye` looking toward `lookAt`, in its node's
// space: the same eye and direction, orbiting at the annotation's depth along it (the point looked
// at when the annotation is behind the eye), as an annotation placed in the view is
const viewAt = (eye: readonly number[], lookAt: readonly number[]) => {
    const forward = lookAt.map((v, i) => v - eye[i]);
    const length = Math.hypot(...forward) || 1;
    // the annotation is at the node's origin
    const depth = eye.reduce((sum, v, i) => sum - (v * forward[i]) / length, 0);
    const target = depth > 1e-3 ? eye.map((v, i) => v + (forward[i] / length) * depth) : [...lookAt];
    const round = (v: number) => Math.round(v * 1e4) / 1e4 || 0;
    return { position: eye.map(round) as Point, target: target.map(round) as Point };
};

/**
 * An annotation, on a node of its own that places it: its title and text, as its panel shows them,
 * the camera that frames it and the view that camera arrives at, the scene it links to, and what
 * opens it. Annotations under one group share its camera, its settings edited once, each seen from
 * its own view; one that needs other settings takes a camera of its own.
 */
const AnnotationInspector = ({
    scene,
    index,
    edit,
    apply,
    onChange,
    editor,
    placing,
    actions
}: AnnotationInspectorProps) => {
    const { doc } = scene;
    const annotation = doc.elements?.annotation?.[index] as Annotation | undefined;
    if (!annotation) return null;
    const ep = (...keys: (string | number)[]) => ['elements', 'annotation', index, ...keys];
    const cameras = doc.elements?.camera ?? [];
    const camera = annotation.camera === undefined ? undefined : cameras[annotation.camera];
    // annotations sharing its camera, it among them
    const sharing = (doc.elements?.annotation ?? []).filter((a) => a.view && a.camera === annotation.camera).length;

    // another camera, or none: one that isn't locked keeps where the annotation was seen from, so
    // switching to a shared camera keeps the view
    const setCamera = (next: number | undefined) => {
        const annotations = doc.elements!.annotation!.slice();
        const { camera: _camera, view: _view, ...rest } = annotation;
        let view = annotation.view;
        if (next === undefined || isLocked(cameras[next])) view = undefined;
        else if (!view && annotation.camera !== undefined) {
            const pose = cameraPoseIn(doc, annotation.camera, annotation.node);
            if (pose) view = viewAt(pose.position, pose.lookAt);
        }
        annotations[index] = { ...rest, ...(next === undefined ? {} : { camera: next }), ...(view ? { view } : {}) };
        onChange({ ...doc, elements: { ...doc.elements, annotation: annotations } });
    };

    return (
        <>
            <PanelSection title="Annotation" icon={KIND_ICONS.annotation} actions={actions}>
                <TextRow
                    label="Title"
                    value={annotation.title}
                    placeholder="Untitled"
                    maxLength={ANNOTATION_LIMITS.titleMax}
                    // a new one is named first
                    focusOnShow={!annotation.title && !annotation.text}
                    onChange={(v) => edit(ep('title'), v)}
                />
                <TextRow
                    label="Text"
                    value={annotation.text}
                    placeholder="What its panel says"
                    maxLength={ANNOTATION_LIMITS.textMax}
                    multiline
                    onChange={(v) => edit(ep('text'), v)}
                />
                <ActionRow>
                    <Button
                        icon="place"
                        variant={placing ? 'primary' : undefined}
                        disabled={!editor}
                        title={
                            placing
                                ? 'Click a splat in the view to put it there. Escape leaves it where it is.'
                                : 'Put it where you click on a splat in the view; the move gizmo moves it too'
                        }
                        onClick={() => editor?.placeAnnotation(placing ? null : { index })}
                    >
                        {placing ? 'Placing…' : 'Place'}
                    </Button>
                </ActionRow>
                <TextRow
                    label="Name"
                    title="What a host page calls it, to open it by name"
                    value={annotation.name ?? ''}
                    placeholder={elementLabel(doc, 'annotation', index, false)}
                    onChange={(v) => edit(ep('name'), v || undefined)}
                />
                <TextRow
                    label="Links to"
                    title="Another scene's id, which its panel offers to open; the host turns it into a page"
                    value={annotation.link?.scene ?? ''}
                    placeholder="No scene"
                    onChange={(v) => edit(ep('link'), v ? { scene: v } : undefined)}
                />
            </PanelSection>
            <PanelSection title="View" icon="camera-panel">
                <SelectRow
                    label="Camera"
                    title="The camera that frames it: opening it makes that camera live, arriving at its view"
                    value={String(annotation.camera ?? '')}
                    options={[
                        { value: '', label: 'None: shown in place' },
                        ...cameras.map((_, i) => ({ value: String(i), label: elementLabel(doc, 'camera', i) }))
                    ]}
                    onChange={(v) => setCamera(v === '' ? undefined : Number(v))}
                />
                {camera && !isLocked(camera) && (
                    <>
                        <PropertyRow label="Seen from">
                            <span className="truncate text-kit-secondary">
                                {annotation.view
                                    ? sharing > 1
                                        ? `Its own view, sharing the camera with ${sharing - 1} more`
                                        : 'Its own view'
                                    : "The camera's home"}
                            </span>
                        </PropertyRow>
                        <ActionRow>
                            <Button
                                icon="crosshair"
                                disabled={!editor}
                                title="See it from the current view, orbiting it"
                                onClick={() => {
                                    if (!editor) return;
                                    const pose = editor.viewPose(annotation.node);
                                    edit(ep('view'), viewAt(pose.position, pose.lookAt));
                                }}
                            >
                                Set from view
                            </Button>
                            <Button
                                icon="shown"
                                disabled={!editor}
                                onClick={() =>
                                    annotation.view
                                        ? editor?.lookFrom(annotation.node, annotation.view, annotation.view.fov ?? camera.fov)
                                        : editor?.lookThrough(annotation.camera!)
                                }
                            >
                                Go to view
                            </Button>
                        </ActionRow>
                        {annotation.view && sharing > 1 && (
                            <ActionRow>
                                <Button
                                    icon="camera-panel"
                                    title="A copy of the shared camera for it alone, at its view, so its settings (its orbit limits, say) can differ"
                                    onClick={() => {
                                        const owned = ownCamera(scene, index);
                                        if (owned) apply(owned.scene);
                                    }}
                                >
                                    Own camera
                                </Button>
                            </ActionRow>
                        )}
                    </>
                )}
            </PanelSection>
            <PanelSection title="Events" icon="trigger">
                <WhenRows
                    doc={doc}
                    onChange={onChange}
                    title="Opens when"
                    matches={(a) => a.action === 'selectAnnotation' && a.annotation === index}
                    action={{ action: 'selectAnnotation', annotation: index }}
                    empty="When the visitor opens it"
                />
            </PanelSection>
        </>
    );
};

export { AnnotationInspector };
