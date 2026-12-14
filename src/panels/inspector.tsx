import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import type { Keying } from '../app/use-keying';
import type { Editor } from '../editor/editor';
import { deleteAnimation, duplicateAnimation } from '../scene/anim-ops';
import type { Path } from '../scene/edit';
import {
    addCamera,
    addEffect,
    addNode,
    addShape,
    COMPONENT_TYPES,
    deleteElement,
    deleteNode,
    shapeOn
} from '../scene/ops';
import type { Scene, Selection } from '../scene/ops';
import type { Compression, StudioFile } from '../scene/project';
import { selectionOf } from '../scene/select';
import { ActionRow, Button, PanelHeader } from '../ui-kit';

import { AnimationInspector } from './animation-inspector';
import { BackgroundPanel } from './background-panel';
import { CameraInspector } from './camera-inspector';
import { ComponentGrip } from './component-grip';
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
    /** A component's drag from its header started (what it is) or ended (null). */
    onDragComponent: (target: Selection | null) => void;
};

/**
 * The inspector column: the selected node with everything on it (a component selected from
 * elsewhere shows its node, the component marked and in view), an effect, an animation, or the
 * scene's open panel.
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
    placing,
    onDragComponent
}: InspectorProps) => {
    const doc = scene.doc;
    const focused = useRef<HTMLDivElement>(null);
    const selectionKey = JSON.stringify(selection);
    // the component selected, in view among its node's
    useEffect(() => {
        focused.current?.scrollIntoView({ block: 'nearest' });
    }, [selectionKey]);

    const lists = doc.elements as Record<string, { node?: number }[]> | undefined;
    // the node shown: the selected node, or the node the selected component is on
    const node =
        selection.kind === 'node'
            ? index
            : selection.kind === 'element' && selection.type !== 'effect'
              ? lists?.[selection.type]?.[index]?.node
              : undefined;

    // a splat's or a node-less sound's own inspector, with its splat's source
    const elementInspector = (type: string, i: number, onDelete: () => void, actions?: ReactNode) => {
        const gsplat = type === 'splat' ? doc.elements?.splat?.[i]?.gsplat : undefined;
        const url = gsplat === undefined ? undefined : doc.assets.gsplat?.[gsplat]?.url;
        const record = studio?.sources.find((r) => r.url === url);
        return (
            <ElementInspector
                doc={doc}
                type={type}
                index={i}
                edit={edit}
                source={record ? { record, check: checks[record.id] ?? null } : null}
                onCompression={onCompression}
                onDelete={onDelete}
                onChange={(next) => apply({ ...scene, doc: next })}
                actions={actions}
            />
        );
    };

    if (node !== undefined) {
        const nodeSelection: Selection = { kind: 'node', id: scene.ids.nodes[node] };
        // a node placing one of a volume's shapes shows the shape
        const placed = shapeOn(doc, node);
        const shape = placed && doc.elements!.volume![placed.volume].shapes[placed.shape];
        // each component on the node, in the outliner's order of types, the selected one marked
        const components = COMPONENT_TYPES.flatMap((type) =>
            (lists?.[type] ?? []).flatMap((element, i) => {
                if (element.node !== node) return [];
                const isFocused = selection.kind === 'element' && selection.type === type && i === index;
                const id = scene.ids.elements[type]?.[i];
                const onDelete = () => apply(deleteElement(scene, type, i), nodeSelection);
                // a volume stays on its node, its shapes being on its children
                const grip =
                    id && type !== 'volume' ? (
                        <ComponentGrip target={{ kind: 'element', type, id }} onDragChange={onDragComponent} />
                    ) : undefined;
                let view: ReactNode;
                if (type === 'camera') {
                    view = (
                        <CameraInspector
                            doc={doc}
                            index={i}
                            edit={edit}
                            keying={keying}
                            viewer={viewer}
                            onGoTo={() => editor?.lookThrough(i)}
                            onDelete={onDelete}
                            onChange={(next) => apply({ ...scene, doc: next })}
                            actions={grip}
                        />
                    );
                } else if (type === 'volume') {
                    view = (
                        <VolumeInspector
                            doc={doc}
                            index={i}
                            edit={edit}
                            placing={placing === i}
                            onPlace={editor && loaded ? () => editor.place(placing === i ? null : i) : undefined}
                            onSelect={(target) => {
                                const found = selectionOf(scene, target);
                                if (found) onSelect(found);
                            }}
                            onAddEffect={(type) => {
                                const added = addEffect(scene, i, type);
                                apply(added.scene, { kind: 'element', type: 'effect', id: added.id });
                            }}
                            onAddShape={(shape) => {
                                const added = addShape(scene, i, shape);
                                if (typeof added === 'string') apply(added);
                                else apply(added.scene, { kind: 'node', id: added.id });
                            }}
                            onSelectNode={(n) => {
                                const nodeId = scene.ids.nodes[n];
                                if (nodeId) onSelect({ kind: 'node', id: nodeId });
                            }}
                            onDelete={onDelete}
                        />
                    );
                } else {
                    view = elementInspector(type, i, onDelete, grip);
                }
                return [
                    <div
                        key={`${type}:${id ?? i}`}
                        className={isFocused ? 'inspector-component focused' : 'inspector-component'}
                        data-component={type}
                        ref={isFocused ? focused : undefined}
                    >
                        {view}
                    </div>
                ];
            })
        );
        return (
            <div className="panel">
                <NodeInspector
                    doc={doc}
                    index={node}
                    edit={edit}
                    keying={keying}
                    canAddCamera={loaded}
                    onAddChild={() => {
                        const added = addNode(scene, node);
                        apply(added.scene, { kind: 'node', id: added.id });
                    }}
                    onAddCamera={() => {
                        if (!viewer) return;
                        const added = addCamera(scene, node, getViewPose(viewer, node));
                        apply(added.scene, { kind: 'element', type: 'camera', id: added.id });
                    }}
                    onDelete={() => apply(deleteNode(scene, node), { kind: 'scene' })}
                >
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
                    {components}
                </NodeInspector>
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
        // a component on no node: a non-spatial sound
        return (
            <div className="panel">
                {elementInspector(selection.type, index, () =>
                    apply(deleteElement(scene, selection.type, index), { kind: 'scene' })
                )}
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
