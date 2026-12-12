import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';

import type { Keying } from '../app/use-keying';
import type { Editor } from '../editor/editor';
import { deleteAnimation, duplicateAnimation } from '../scene/anim-ops';
import type { Path } from '../scene/edit';
import { addCamera, addEffect, addNode, addShape, deleteElement, deleteNode, shapeOn } from '../scene/ops';
import type { Scene, Selection } from '../scene/ops';
import type { Compression, StudioFile } from '../scene/project';
import { selectionOf } from '../scene/select';
import { ActionRow, Button, PanelHeader } from '../ui-kit';

import { AnimationInspector } from './animation-inspector';
import { BackgroundPanel } from './background-panel';
import { CameraInspector } from './camera-inspector';
import { EffectInspector } from './effect-inspector';
import { ElementInspector } from './element-inspector';
import { LookPanel } from './look-panel';
import { NodeInspector } from './node-inspector';
import { ShapeSection } from './shape-section';
import { ValueEventsProvider } from './value-events';
import { VolumeInspector } from './volume-inspector';

type SceneTab = 'look' | 'background';

/** The scene's side panels, opened from the right toolbar into the inspector column. */
const SCENE_PANELS: { id: SceneTab; label: string; icon: string }[] = [
    { id: 'look', label: 'Look', icon: 'colors' },
    { id: 'background', label: 'Background', icon: 'image' }
];

type InspectorProps = {
    scene: Scene;
    /** The selection, resolved: the scene, or a node, element or animation that exists. */
    selection: Selection;
    /** The selected node's, element's or animation's index. */
    index: number;
    /** The scene's panel shown when the scene is selected. */
    tab: SceneTab;
    edit: (path: Path, value: unknown) => void;
    /** A structural edit, or the reason it was refused, and what to select after it. */
    apply: (result: Scene | string, select?: Selection) => void;
    /** Edits made together, as one undo step. */
    group: (run: () => void) => void;
    /** Keying while the timeline previews an animation. */
    keying: Keying;
    viewer: ViewerHandle | null;
    editor: Editor | null;
    /** Whether the scene has loaded, so the view can place cameras. */
    loaded: boolean;
    studio: StudioFile | null;
    /** What each source was found to be when last checked, by record id. */
    checks: Record<string, 'ok' | 'missing' | 'unchecked'>;
    onCompression: (record: string, compression: Compression) => void;
    /** Selects something the inspector names. */
    onSelect: (selection: Selection) => void;
    /** The volume Place is armed on, or null. */
    placing: number | null;
};

/**
 * The inspector column: the selected node, element or animation, or the scene's open panel.
 *
 * @param props - The scene, the selection, and what edits do.
 * @returns The inspector.
 */
const Inspector = (props: InspectorProps) => (
    <ValueEventsProvider scene={props.scene} apply={(next) => props.apply(next)}>
        <InspectorBody {...props} />
    </ValueEventsProvider>
);

// The inspector's content, for the selection
const InspectorBody = ({
    scene,
    selection,
    index,
    tab,
    edit,
    apply,
    group,
    keying,
    viewer,
    editor,
    loaded,
    studio,
    checks,
    onCompression,
    onSelect,
    placing
}: InspectorProps) => {
    const doc = scene.doc;

    if (selection.kind === 'node') {
        // a node placing one of a volume's shapes shows the shape too
        const placed = shapeOn(doc, index);
        const shape = placed && doc.elements!.volume![placed.volume].shapes[placed.shape];
        return (
            <div className="panel">
                <NodeInspector
                    doc={doc}
                    index={index}
                    edit={edit}
                    keying={keying}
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
                {placed && shape && (
                    <ShapeSection
                        shape={shape}
                        path={['elements', 'volume', placed.volume, 'shapes', placed.shape]}
                        edit={edit}
                    >
                        <ActionRow>
                            <Button
                                icon="node-box"
                                onClick={() => {
                                    const id = scene.ids.elements.volume?.[placed.volume];
                                    if (id) onSelect({ kind: 'element', type: 'volume', id });
                                }}
                            >
                                Select volume
                            </Button>
                        </ActionRow>
                    </ShapeSection>
                )}
            </div>
        );
    }

    if (selection.kind === 'animation') {
        return (
            <div className="panel">
                <AnimationInspector
                    scene={scene}
                    index={index}
                    edit={edit}
                    apply={apply}
                    group={group}
                    onDuplicate={() => {
                        const copy = duplicateAnimation(scene, index);
                        apply(copy.scene, { kind: 'animation', id: copy.id });
                    }}
                    onDelete={() => apply(deleteAnimation(scene, index), { kind: 'scene' })}
                />
            </div>
        );
    }

    if (selection.kind === 'element' && selection.type === 'camera') {
        return (
            <div className="panel">
                <CameraInspector
                    doc={doc}
                    index={index}
                    edit={edit}
                    keying={keying}
                    viewer={viewer}
                    onGoTo={() => editor?.lookThrough(index)}
                    onDelete={() => apply(deleteElement(scene, 'camera', index), { kind: 'scene' })}
                    onChange={(next) => apply({ ...scene, doc: next })}
                />
            </div>
        );
    }

    if (selection.kind === 'element' && selection.type === 'volume') {
        return (
            <div className="panel">
                <VolumeInspector
                    doc={doc}
                    index={index}
                    edit={edit}
                    placing={placing === index}
                    onPlace={editor && loaded ? () => editor.place(placing === index ? null : index) : undefined}
                    onSelect={(target) => {
                        const found = selectionOf(scene, target);
                        if (found) onSelect(found);
                    }}
                    onAddEffect={(type) => {
                        const added = addEffect(scene, index, type);
                        apply(added.scene, { kind: 'element', type: 'effect', id: added.id });
                    }}
                    onAddShape={(shape) => {
                        const added = addShape(scene, index, shape);
                        if (typeof added === 'string') apply(added);
                        else apply(added.scene, { kind: 'node', id: added.id });
                    }}
                    onSelectNode={(node) => {
                        const id = scene.ids.nodes[node];
                        if (id) onSelect({ kind: 'node', id });
                    }}
                    onDelete={() => apply(deleteElement(scene, 'volume', index), { kind: 'scene' })}
                />
            </div>
        );
    }

    if (selection.kind === 'element' && selection.type === 'effect') {
        return (
            <div className="panel">
                <EffectInspector
                    doc={doc}
                    index={index}
                    edit={edit}
                    onSelectVolume={(volume) => {
                        const id = scene.ids.elements.volume?.[volume];
                        if (id) onSelect({ kind: 'element', type: 'volume', id });
                    }}
                    onDelete={() => apply(deleteElement(scene, 'effect', index), { kind: 'scene' })}
                />
            </div>
        );
    }

    if (selection.kind === 'element') {
        // a splat's source, with what Studio last found it to be
        const gsplat = selection.type === 'splat' ? doc.elements?.splat?.[index]?.gsplat : undefined;
        const url = gsplat === undefined ? undefined : doc.assets.gsplat?.[gsplat]?.url;
        const record = studio?.sources.find((r) => r.url === url);
        return (
            <div className="panel">
                <ElementInspector
                    doc={doc}
                    type={selection.type}
                    index={index}
                    edit={edit}
                    source={record ? { record, check: checks[record.id] ?? null } : null}
                    onCompression={onCompression}
                    onDelete={() => apply(deleteElement(scene, selection.type, index), { kind: 'scene' })}
                    onChange={(next) => apply({ ...scene, doc: next })}
                />
            </div>
        );
    }

    const panel = SCENE_PANELS.find((p) => p.id === tab)!;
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

export type { SceneTab };
export { Inspector, SCENE_PANELS };
