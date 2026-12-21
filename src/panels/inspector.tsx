import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import type { Keying } from '../app/use-keying';
import type { AnnotationPlace, Editor, PlaceTarget } from '../editor/editor';
import { setUserControlled } from '../scene/anim-ops';
import type { CollisionState } from '../scene/collision';
import type { CollisionFile } from '../scene/collision-files';
import type { Path } from '../scene/edit';
import { duplicateLook } from '../scene/looks';
import { addEffect, COMPONENT_TYPES, deleteElement, setLookAt, shapeOn } from '../scene/ops';
import type { Scene, Selection } from '../scene/ops';
import { selectionOf } from '../scene/select';
import type { CollisionSettings, Compression, StudioState } from '../scene/studio-file';
import { PanelHeader } from '../ui-kit';
import type { MenuItem } from '../ui-kit';

import { AnimationInspector, TrackInspector } from './animation-inspector';
import { AnnotationInspector } from './annotation-inspector';
import { BackgroundPanel } from './background-panel';
import { CameraInspector } from './camera-inspector';
import { CollisionInspector } from './collision-inspector';
import { ComponentGrip } from './component-grip';
import { ComponentRemove } from './component-remove';
import { EffectInspector } from './effect-inspector';
import { ElementInspector } from './element-inspector';
import { ExperiencePanel } from './experience-panel';
import { LookPanel } from './look-panel';
import { NodeInspector } from './node-inspector';
import { ShapeSection } from './shape-section';
import { SoundInspector } from './sound-inspector';
import { ValueEventsProvider } from './value-events';
import { VolumeInspector } from './volume-inspector';

type SceneTab = 'experience' | 'look' | 'background';

// what removing a component takes with it, where it takes more
const REMOVE_TITLES: Record<string, string> = {
    volume: 'Remove the volume, with the effects acting in it and its shapes’ nodes',
    splat: 'Remove the splat, with the tracks animating it',
    camera: 'Remove the camera, with the tracks animating it',
    sound: 'Remove the sound, with the tracks animating it and the actions playing it'
};

/** The scene's side panels, opened from the right toolbar into the inspector column. */
const SCENE_PANELS: { id: SceneTab; label: string; icon: string }[] = [
    { id: 'experience', label: 'Experience', icon: 'flag' },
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
    /** Keying while the timeline previews an animation. */
    keying: Keying;
    viewer: ViewerHandle | null;
    editor: Editor | null;
    /** Whether the scene has loaded, so the view can place cameras. */
    loaded: boolean;
    studio: StudioState | null;
    /** What each source was found to be when last checked, by record id. */
    checks: Record<string, 'ok' | 'missing' | 'unchecked'>;
    onCompression: (record: string, compression: Compression) => void;
    /** The collision pointed at a file the project has. */
    onCollisionFile: (file: CollisionFile) => void;
    /** Asks for a new collision file; null outside a project opened from a folder. */
    onChooseCollision: (() => void) | null;
    /** Asks for a skybox image to show; null outside a project opened from a folder. */
    onImportSkybox: (() => void) | null;
    /** Switches the collision to generated; null outside a project opened from a folder. */
    onGenerateCollision: (() => void) | null;
    /** The generated collision's settings changed. */
    onCollisionSettings: (change: Partial<CollisionSettings<string>>) => void;
    /** Moves the generated collision's seed to where the view is; null before the scene has loaded. */
    onSeedAtView: (() => void) | null;
    /** Where the generated collision stands; null when it isn't generated. */
    collisionState: CollisionState | null;
    /** Selects something the inspector names. */
    onSelect: (selection: Selection) => void;
    /** What Place is armed on, or null. */
    placing: PlaceTarget | null;
    /** What placing an annotation puts down, while armed, or null. */
    placingAnnotation: AnnotationPlace | null;
    /** A component's drag from its header started (what it is) or ended (null). */
    onDragComponent: (target: Selection | null) => void;
    /** The menu of components to add to a node. */
    componentItems: (node: number) => (MenuItem | null)[];
    /** Where Studio reads an asset's file, for hearing a sound; null when it can't. */
    assetUrl: ((url: string) => string) | null;
    /** The look the Look tab opens on, when something asked for one; null for the start camera's. */
    shownLook: number | null;
    /** Opens the Look tab on a look. */
    onShowLook: (index: number) => void;
    /** The look the Look tab edits, for the view to show; null once it closes. */
    onEditingLook: (look: number | null) => void;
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
    keying,
    viewer,
    editor,
    loaded,
    studio,
    checks,
    onCompression,
    onCollisionFile,
    onChooseCollision,
    onImportSkybox,
    onGenerateCollision,
    onCollisionSettings,
    onSeedAtView,
    collisionState,
    onSelect,
    placing,
    placingAnnotation,
    onDragComponent,
    componentItems,
    assetUrl,
    shownLook,
    onShowLook,
    onEditingLook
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

    // a splat's or a sound's own inspector, with its splat's source
    const elementInspector = (type: string, i: number, actions: ReactNode) => {
        if (type === 'sound') {
            return (
                <SoundInspector
                    doc={doc}
                    index={i}
                    edit={edit}
                    keying={keying}
                    onChange={(next) => apply({ ...scene, doc: next })}
                    assetUrl={assetUrl}
                    reach={() => {
                        const node = doc.elements?.sound?.[i]?.node;
                        return editor && loaded && node !== undefined ? editor.focusIn(node).radius : 1;
                    }}
                    actions={actions}
                />
            );
        }
        if (type === 'collision') {
            return (
                <CollisionInspector
                    doc={doc}
                    ids={scene.ids}
                    index={i}
                    edit={edit}
                    record={studio?.builds.collision ?? null}
                    state={collisionState}
                    onFile={onCollisionFile}
                    onChoose={onChooseCollision}
                    onGenerate={onGenerateCollision}
                    onSettings={onCollisionSettings}
                    onSeedAtView={onSeedAtView}
                    actions={actions}
                />
            );
        }
        const gsplat = type === 'splat' ? doc.elements?.splat?.[i]?.gsplat : undefined;
        const url = gsplat === undefined ? undefined : doc.assets.gsplat?.[gsplat]?.url;
        const record = studio?.builds.splats.find((r) => r.url === url);
        return (
            <ElementInspector
                doc={doc}
                type={type}
                index={i}
                edit={edit}
                source={record ? { record, check: checks[record.id] ?? null } : null}
                onCompression={onCompression}
                keying={keying}
                actions={actions}
            />
        );
    };

    if (node !== undefined) {
        const nodeSelection: Selection = { kind: 'node', id: scene.ids.nodes[node] };
        // a node placing one of a volume's shapes shows the shape
        const placed = shapeOn(doc, node);
        const shape = placed && doc.elements!.volume![placed.volume].shapes[placed.shape];
        const placingShape = !!placed && placing?.volume === placed.volume && placing.shape === placed.shape;
        // each component on the node, in the outliner's order of types, the selected one marked
        const components = COMPONENT_TYPES.flatMap((type) =>
            (lists?.[type] ?? []).flatMap((element, i) => {
                if (element.node !== node) return [];
                const isFocused = selection.kind === 'element' && selection.type === type && i === index;
                const id = scene.ids.elements[type]?.[i];
                // in its header: its grip (a volume stays on its node, its shapes being on its
                // children), and the button taking it off the node
                const actions = (
                    <>
                        {id && type !== 'volume' && (
                            <ComponentGrip target={{ kind: 'element', type, id }} onDragChange={onDragComponent} />
                        )}
                        <ComponentRemove
                            label={`Remove ${type}`}
                            title={REMOVE_TITLES[type]}
                            onRemove={() => apply(deleteElement(scene, type, i), nodeSelection)}
                        />
                    </>
                );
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
                            onNewLook={() => {
                                // a copy of its look, taken by this camera, open in the Look tab
                                const added = duplicateLook(scene, doc.elements!.camera![i].look ?? 0);
                                const next = added.scene.doc;
                                const cameras = next.elements!.camera!.slice();
                                cameras[i] = { ...cameras[i], look: added.index };
                                apply({ ...added.scene, doc: { ...next, elements: { ...next.elements, camera: cameras } } });
                                onShowLook(added.index);
                            }}
                            onSetUserControlled={(on) => {
                                const done = setUserControlled(scene, i, on);
                                apply(done.scene);
                                if (done.message) apply(done.message);
                            }}
                            onChange={(next) => apply({ ...scene, doc: next })}
                            actions={actions}
                        />
                    );
                } else if (type === 'annotation') {
                    view = (
                        <AnnotationInspector
                            scene={scene}
                            index={i}
                            edit={edit}
                            onChange={(next) => apply({ ...scene, doc: next })}
                            editor={editor && loaded ? editor : null}
                            placing={placingAnnotation !== null && 'index' in placingAnnotation && placingAnnotation.index === i}
                            actions={actions}
                        />
                    );
                } else if (type === 'volume') {
                    view = (
                        <VolumeInspector
                            doc={doc}
                            index={i}
                            edit={edit}
                            placing={placing?.volume === i && placing.shape === null}
                            onPlace={
                                editor && loaded
                                    ? () => editor.place(placing?.volume === i && placing.shape === null ? null : i)
                                    : undefined
                            }
                            onSelect={(target) => {
                                const found = selectionOf(scene, target);
                                if (found) onSelect(found);
                            }}
                            onAddEffect={(type) => {
                                const added = addEffect(scene, i, type);
                                apply(added.scene, { kind: 'element', type: 'effect', id: added.id });
                            }}
                            actions={actions}
                        />
                    );
                } else {
                    view = elementInspector(type, i, actions);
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
                    componentItems={componentItems(node)}
                    onLookAt={(target) => {
                        const done = setLookAt(scene, node, target);
                        apply(done.scene);
                        if (done.message) apply(done.message);
                    }}
                >
                    {placed && shape && (
                        <ShapeSection
                            shape={shape}
                            path={['elements', 'volume', placed.volume, 'shapes', placed.shape]}
                            edit={edit}
                            placing={placingShape}
                            onPlace={
                                editor && loaded
                                    ? () => editor.place(placingShape ? null : placed.volume, placed.shape)
                                    : undefined
                            }
                        />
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
                    bounds={viewer?.sceneBounds ?? null}
                />
            </div>
        );
    }

    if (selection.kind === 'track') {
        return (
            <div className="panel">
                <TrackInspector
                    scene={scene}
                    index={scene.ids.animations.findIndex((a) => a.id === selection.animation)}
                    track={index}
                    edit={edit}
                    apply={apply}
                    bounds={viewer?.sceneBounds ?? null}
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
                    actions={
                        // its volume shown after, where its effects are listed
                        <ComponentRemove
                            label="Delete effect"
                            onRemove={() => {
                                const volume = doc.elements?.effect?.[index]?.volume;
                                const id = volume === undefined ? undefined : scene.ids.elements.volume?.[volume];
                                apply(
                                    deleteElement(scene, 'effect', index),
                                    id ? { kind: 'element', type: 'volume', id } : { kind: 'scene' }
                                );
                            }}
                        />
                    }
                />
            </div>
        );
    }

    if (selection.kind === 'element') {
        // a component on no node: a non-spatial sound
        return (
            <div className="panel">
                {elementInspector(
                    selection.type,
                    index,
                    <ComponentRemove
                        label={`Delete ${selection.type}`}
                        onRemove={() => apply(deleteElement(scene, selection.type, index), { kind: 'scene' })}
                    />
                )}
            </div>
        );
    }

    // the look panel's header chooses the look it edits, so it is the panel's own
    if (tab === 'look') {
        return <LookPanel scene={scene} edit={edit} apply={apply} initial={shownLook} onEditing={onEditingLook} />;
    }
    const panel = SCENE_PANELS.find((p) => p.id === tab)!;
    return (
        <>
            <PanelHeader icon={panel.icon} title={panel.label} />
            <div className="panel">
                {tab === 'experience' ? (
                    <ExperiencePanel scene={scene} edit={edit} apply={apply} onSelect={onSelect} />
                ) : (
                    <BackgroundPanel doc={doc} edit={edit} onImport={onImportSkybox} />
                )}
            </div>
        </>
    );
};

export type { SceneTab };
export { Inspector, SCENE_PANELS };
