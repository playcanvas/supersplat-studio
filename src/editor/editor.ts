// The edit viewport's widgets, drawn by the viewer's own engine over the scene: a frustum for each
// camera, each animated camera's path, each splat's bounds, each volume's outline, the sphere each
// 3D sound is heard in, a ground grid, move and rotate gizmos on the selection, and the engine's
// shape gizmo on a selected volume or 3D sound to size it. The viewer's own controls move the view.
// A click selects what's under the pointer (a camera's frustum, else a volume's outline, else a
// sound's sphere, else the node of the splat there), and a double-click
// turns the view to face it. Place puts a volume where the user clicks and sizes it by dragging out, or an
// annotation (its node) on the splat the user clicks. None of
// it shows while the experience plays, or in preview, which shows the scene as a visitor sees it
// from wherever the view is. A splat's bounds and a camera's path show only while it's selected.

import {
    getEditorScene,
    getViewPose,
    pick,
    previewAnimation,
    releaseEditInput,
    setEditHidden,
    setEditReach,
    setViewThrough,
    sampleTrack,
    setEditView
} from '@playcanvas/supersplat-viewer/authoring';
import type { EditorScene } from '@playcanvas/supersplat-viewer/authoring';
import { isKeyed } from '@playcanvas/supersplat-viewer/settings';
import type {
    CameraPose,
    ExperienceSettingsV3,
    SceneBounds,
    Transform,
    Volume,
    VolumeShape
} from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import {
    ASPECT_MANUAL,
    BoundingBox,
    BoxGizmo,
    CameraGizmo,
    CapsuleGizmo,
    Color,
    ConeGizmo,
    CylinderGizmo,
    Entity,
    EVENT_PRERENDER_LAYER,
    Gizmo,
    Mat4,
    Quat,
    Ray,
    RotateGizmo,
    ScaleGizmo,
    SphereGizmo,
    TranslateGizmo,
    Vec3
} from 'playcanvas';
import type { AppBase, CameraComponent, EventHandle, Layer, RenderComponent, TransformGizmo } from 'playcanvas';

import { madeTrack, played } from '../scene/anim-ops';
import { cameraPose, poseSpace } from '../scene/camera-pose';
import { shapeOn, subtree } from '../scene/ops';
import { scaleVolume, volumeRadius } from '../scene/volume';
import type { ShapeType, VolumeSize } from '../scene/volume';

import { volumeLines } from './volume-lines';

/** What the editor can select and move: a node, a camera element, or a volume (on its node). */
type EditorTarget =
    { kind: 'node'; index: number } | { kind: 'camera'; index: number } | { kind: 'volume'; index: number };

type Point = [number, number, number];

/** A new annotation to put down: the node it goes under (-1 for the top level). */
type AnnotationPlace = { parent: number };

/**
 * The tool on the selection: move, rotate or (uniform) scale by the gizmo, or place, which puts it
 * on the splats where the pointer presses (a volume or a shape sized as the press drags out).
 */
type Tool = 'translate' | 'rotate' | 'scale' | 'place';

/** What the edit view shows, by kind; none of it is the experience's. */
type Shown = {
    splats: boolean;
    cameras: boolean;
    paths: boolean;
    volumes: boolean;
    sounds: boolean;
    annotations: boolean;
    grid: boolean;
};

const SHOW_ALL: Shown = {
    splats: true,
    cameras: true,
    paths: true,
    volumes: true,
    sounds: true,
    annotations: true,
    grid: true
};

/** What a click in the view chooses: what the editor selects, or a sound. */
type Picked = EditorTarget | { kind: 'sound'; index: number };

/** A change made in the viewport, for Studio to write to the document as one edit. */
type ViewportEdit =
    | {
          kind: 'node';
          index: number;
          transform: { position: [number, number, number]; rotation: [number, number, number]; scale: number };
          /** Shown at an animation's transform, which it changes instead. */
          previewed?: boolean;
      }
    /** A camera's pose; `previewed` when it was shown at an animation's pose, which it changes instead. */
    | { kind: 'camera'; index: number; pose: CameraPose; previewed?: boolean }
    /** A new annotation placed: the node it goes under (-1 for the top level), where it is and the view it was placed from, in world space. */
    | { kind: 'annotation-placed'; parent: number; position: Point; view: { position: Point; target: Point } }
    /** A volume placed: the volume, its shapes sized as dragged out, and where its node went, in its parent's space. */
    | { kind: 'volume'; index: number; volume: Volume; position: [number, number, number]; placed: true }
    /**
     * A volume's shape sized by its handles, or placed: its new size, and where its node went, in
     * its parent's space, when a box face or Place moved it.
     */
    | {
          kind: 'shape';
          volume: number;
          shape: number;
          size: VolumeSize;
          position?: [number, number, number];
          placed?: true;
      }
    /** A 3D sound's distance, sized by its sphere's handles, in its node's space. */
    | { kind: 'sound'; index: number; distance: number };

type EditorCallbacks = {
    /** A click in the viewport chose this, or nothing. */
    select: (target: Picked | null) => void;
    commit: (edit: ViewportEdit) => void;
    /** Place was armed on a volume or one of its shapes, or ended (null). */
    placing?: (placing: PlaceTarget | null) => void;
    /** Placing an annotation was armed, or ended (null). */
    placingAnnotation?: (placing: AnnotationPlace | null) => void;
    /** A camera key's frustum was clicked: the timeline goes to it. */
    seek?: (animation: number, time: number) => void;
};

/** What Place puts down: a volume (its node, every shape sized together), or one of its shapes. */
type PlaceTarget = { volume: number; shape: number | null };

type ShapeGizmo = BoxGizmo | SphereGizmo | CapsuleGizmo | CylinderGizmo | ConeGizmo;

// A placement under way: the volume, its size as dragged out, and the drag
type Placing = {
    index: number;
    /** The shape placed, or null for the whole volume. */
    shape: number | null;
    volume: Volume;
    drag: {
        id: number;
        x: number;
        y: number;
        last: { x: number; y: number };
        // the centre in world space once the pick lands, and its depth in the view
        centre: Vec3 | null;
        depth: number;
        moved: boolean;
        ended: boolean;
    } | null;
};

// how far in front of the surface clicked an annotation goes, as a share of its distance from the
// eye, so its hotspot isn't buried in the splat
const SURFACE_OFFSET = 0.01;

// a camera's frustum, drawn this deep, m: about a real camera's body, with a line out to its
// focus. In a small scene, no deeper than this share of the scene's radius
const FRUSTUM_DEPTH = 0.25;
const FRUSTUM_SHARE = 0.05;

// how near a camera's focus point a press must be to drag it, px
const FOCUS_HIT_PX = 8;

// samples along an animated camera's path
const PATH_SAMPLES = 240;

// how recently a widget must have taken a press for a double-click to be on it, ms
const WIDGET_PRESS_MS = 600;

// a click: a press that moves less than this, px, and lets go within this, ms
const CLICK_SLOP = 4;
const CLICK_MS = 500;

// how near a frustum's line a click must be to choose its camera, px
const LINE_HIT_PX = 6;

// a camera frustum's edges, as pairs of the corners getFrustumCorners gives
const FRUSTUM_EDGES = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];

// how far a point is from a segment, on the screen
const segmentDistance = (px: number, py: number, a: Vec3, b: Vec3) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
};

// The engine's camera gizmo, for a v3 camera, which has no clipping planes: no near or far
// handle, the frustum a small widget of its own size. A patch until the engine's gizmo takes an
// option for it
class FocusGizmo extends CameraGizmo {
    constructor(...args: ConstructorParameters<typeof CameraGizmo>) {
        super(...args);
        // the engine's up triangle shows its point down from in front of the camera (the mesh's
        // far face points the other way), so from in front it turns about its upright to face the
        // eye, pointing up from either side
        type Cone = (kind: string, center: Vec3, rotation: Quat, ...rest: unknown[]) => void;
        const renderer = (this as unknown as { _renderer: { cone: Cone } })._renderer;
        const cone = renderer.cone.bind(renderer);
        const turned = new Quat().setFromEulerAngles(0, 0, 180);
        const rotation = new Quat();
        const ahead = new Vec3();
        const toEye = new Vec3();
        renderer.cone = (kind, center, turn, ...rest) => {
            if (kind === 'triangle') {
                // the camera's forward, as the engine turns the cone to its view
                turn.transformVector(Vec3.DOWN, ahead);
                toEye.sub2(this._camera.entity.getPosition(), center);
                if (toEye.dot(ahead) > 0) turn = rotation.mul2(turn, turned);
            }
            cone(kind, center, turn, ...rest);
        };
    }

    protected _handle(...args: Parameters<CameraGizmo['_handle']>) {
        return args[3] === 'nearClip' || args[3] === 'farClip' ? false : super._handle(...args);
    }
}

// after every gizmo's solid parts: lines, handles and arrows
const FILLS_LAST = 1 << 29;

// A handle gizmo's translucent sides drawn after every gizmo's solid parts, which write depth, and
// writing none themselves: they tint what's behind them and never hide a handle or a line, a gizmo's
// own or another's. A patch until the engine's gizmos draw this way
type FillPools = { _fills: { drawOrder: number; items: { shape: { depthWrite: boolean } }[] }[]; end: () => void };
const drawFillsLast = (gizmo: Gizmo) => {
    const renderer = (gizmo as unknown as { _renderer: FillPools })._renderer;
    for (const pool of renderer._fills) pool.drawOrder = FILLS_LAST;
    const end = renderer.end.bind(renderer);
    // sides are made as they're first drawn, before the frame renders
    renderer.end = () => {
        for (const pool of renderer._fills) {
            for (const { shape } of pool.items) if (shape.depthWrite) shape.depthWrite = false;
        }
        end();
    };
};

// whether a point is inside a triangle, on the screen; one too small to see (a far camera's) has
// no inside
const inTriangle = (px: number, py: number, a: Vec3, b: Vec3, c: Vec3) => {
    if (Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) < 4) return false;
    const side = (p: Vec3, q: Vec3) => (q.x - p.x) * (py - p.y) - (q.y - p.y) * (px - p.x);
    const ab = side(a, b);
    const bc = side(b, c);
    const ca = side(c, a);
    return (ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0);
};

const COLORS = {
    grid: new Color(1, 1, 1, 0.08),
    axisX: new Color(0.9, 0.3, 0.3, 0.5),
    axisZ: new Color(0.3, 0.5, 0.9, 0.5),
    boundsSelected: new Color(1, 1, 1, 0.6),
    pathSelected: new Color(1, 0.6, 0.1, 1),
    key: new Color(1, 1, 1, 0.9),
    camera: new Color(0.8, 0.85, 0.9, 1),
    focus: new Color(0.8, 0.85, 0.9, 0.45),
    // the selected camera, as its path
    cameraSelected: new Color(1, 0.6, 0.1, 1),
    // the selected node's origin, as a selected camera
    nodeSelected: new Color(1, 0.6, 0.1, 1),
    volume: new Color(0.35, 0.8, 1, 0.45),
    sound: new Color(0.75, 0.55, 1, 0.45)
};

// a 3D sound's source: a cross this share of the room a widget is framed with
const SOURCE_SHARE = 0.3;

const worldScale = new Vec3();

const round = (value: number, places = 4) => {
    const f = 10 ** places;
    return Math.round(value * f) / f || 0;
};
const array = (v: Vec3, places?: number): [number, number, number] => [
    round(v.x, places),
    round(v.y, places),
    round(v.z, places)
];

// a tidy spacing for grid lines over a span
const niceStep = (span: number) => {
    const raw = span / 10;
    const power = 10 ** Math.floor(Math.log10(raw));
    const unit = raw / power;
    return (unit < 2 ? 1 : unit < 5 ? 2 : 5) * power;
};

// A render pass as far as finding a layer's render steps goes
type PassLike = {
    layerRenderSteps?: { layer: Layer; transparent: boolean; clearDepth: boolean }[];
    beforePasses?: PassLike[];
    afterPasses?: PassLike[];
};

// Marks a layer's opaque render step, in the passes or any they run before or after, to clear depth
const markDepthClear = (passes: PassLike[] | undefined, layer: Layer) => {
    for (const pass of passes ?? []) {
        for (const step of pass.layerRenderSteps ?? []) {
            if (step.layer === layer && !step.transparent) step.clearDepth = true;
        }
        markDepthClear(pass.beforePasses, layer);
        markDepthClear(pass.afterPasses, layer);
    }
};

class Editor {
    private viewer: ViewerHandle;

    private scene: EditorScene;

    private app: AppBase;

    private callbacks: EditorCallbacks;

    private layer: Layer;

    // the move and turn handles, drawn over everything, as SuperSplat's editor draws them
    private transformLayer: Layer;

    private doc: ExperienceSettingsV3 | null = null;

    private selection: EditorTarget | null = null;

    // the poses cameras are shown at while an animation is previewed, by camera index, in their
    // node's space; their own poses otherwise
    private preview: ReadonlyMap<number, CameraPose> | null = null;

    // the transforms nodes are shown at while an animation that moves them is previewed, by index
    private previewNodes: ReadonlyMap<number, Required<Transform>> | null = null;

    private destroyed = false;

    // the view as the viewer has it this frame, world space: the eye, the point it orbits, how far
    // that is, and the field of view
    private view = { eye: new Vec3(), target: new Vec3(), distance: 1, fov: 60 };

    // the scene's size, which sets what counts as at the eye, and how deep cameras are drawn
    private sceneRadius = 1;

    // the transform tool, or none
    private tool: Tool | null = 'translate';

    private editing = true;

    // one entity per document camera, carrying a camera component the gizmos draw
    private proxies: Entity[] = [];

    private proxyRoot: Entity;

    private frustums: CameraGizmo;

    private selectedFrustum: CameraGizmo;

    private translate: TranslateGizmo;

    private rotate: RotateGizmo;

    private scale: ScaleGizmo;

    // the engine's shape gizmos, one shows on a selected volume
    private shapes: Record<ShapeType, ShapeGizmo>;

    // the engine's sphere gizmo on a selected 3D sound, sizing how far it's heard
    private soundSphere: SphereGizmo;

    // a shape handle being dragged
    private sizing = false;

    // whether the volumes' outlines show
    private shown: Shown = SHOW_ALL;

    // the nodes hidden in the view, with what's under them
    private hiddenNodes: readonly number[] = [];

    // the selected camera's keys, drawn as small frustums, each with its animation and time
    private keyFrustums: { animation: number; time: number; points: Vec3[] }[] = [];

    // each camera's focus, how far ahead of its eye in world units; and the focus being dragged
    private focusDistances: number[] = [];

    private focusDrag: { index: number; id: number; distance: number } | null = null;

    /** Showing the scene with no widgets, as a visitor sees it. */
    private visitorView = false;

    private placing: Placing | null = null;

    // the node the Place tool puts down, when it isn't a volume's or a shape's, which `placing` sizes
    private placingNode: number | null = null;

    // a new annotation to put down, while armed, and how many times it has been, so a pick from an
    // earlier arming lands in none later
    private placingAnnotation: AnnotationPlace | null = null;

    private placings = 0;

    // lines drawn every frame, as pairs of points
    private lines: { points: Vec3[]; color: Color }[] = [];

    private framed = false;

    // how far the widgets reach from the scene's center
    private reach = 0;

    private handles: EventHandle[] = [];

    private dragging = false;

    // the scene's bounds the widgets were last built for: the viewer gives a new object when the
    // splats change
    private bounds: SceneBounds | null = null;

    // the last press a widget took, so a double-click on it isn't taken as one on the scene
    private widgetPress: { at: number; kind: 'icon' | 'handle' } | null = null;

    // the last camera icon pressed, and when: a double-click on it frames it, though the move
    // gizmo the first click put on the camera takes the second press
    private iconPress: { at: number; camera: number } | null = null;

    private canvas: HTMLCanvasElement;

    // the left press in progress, to tell a click from a drag
    private press: { id: number; x: number; y: number; at: number; widget: boolean } | null = null;

    // counts clicks, so a pick that comes back after a newer click is dropped
    private clicks = 0;

    private onDoubleClick = (e: MouseEvent) => {
        this.doubleClick(e);
    };

    private onPointerDown = (e: PointerEvent) => {
        // a gizmo listening first has taken a press it hit
        this.press =
            e.button === 0 && !e.shiftKey
                ? { id: e.pointerId, x: e.clientX, y: e.clientY, at: performance.now(), widget: e.defaultPrevented }
                : null;
    };

    private onPointerUp = (e: PointerEvent) => {
        const { press } = this;
        this.press = null;
        if (!press || e.pointerId !== press.id || !this.editing) return;
        const widget = press.widget || (this.widgetPress !== null && this.widgetPress.at >= press.at - 50);
        const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y);
        if (!widget && moved < CLICK_SLOP && performance.now() - press.at < CLICK_MS) this.click(e);
    };

    constructor(viewer: ViewerHandle, callbacks: EditorCallbacks) {
        this.viewer = viewer;
        this.callbacks = callbacks;
        this.scene = getEditorScene(viewer);
        this.app = viewer.app;
        const { app } = this;
        const cameraComponent = this.scene.camera.camera!;
        this.canvas = app.graphicsDevice.canvas as HTMLCanvasElement;

        this.canvas.addEventListener('dblclick', this.onDoubleClick);

        // one layer over the scene, keeping its depth, for the gizmos and lines
        this.layer = Gizmo.createLayer(app, 'Studio overlay', undefined, true);
        this.transformLayer = Gizmo.createLayer(app, 'Studio transform');
        // CameraFrame renders the layers after the scene's with their clears off, so the transform
        // layer's render step is marked to clear depth as it starts. The forward pass reads the mark
        // just after this event, and clears once it has bound the camera's view; clearing the device
        // here instead fails on WebGPU when nothing has drawn in the pass yet (splats still loading)
        this.handles.push(
            app.scene.on(EVENT_PRERENDER_LAYER, (camera: CameraComponent, layer: Layer, transparent: boolean) => {
                if (layer === this.transformLayer && !transparent && camera === cameraComponent) {
                    markDepthClear(cameraComponent.framePasses as unknown as PassLike[], layer);
                }
            })
        );

        this.proxyRoot = new Entity('studio cameras');
        app.root.addChild(this.proxyRoot);

        this.frustums = new FocusGizmo(cameraComponent, this.layer);
        this.frustums.setTheme({ base: COLORS.camera });
        // only the selected camera's frustum is filled, so the others stay quiet
        this.frustums.theme.fill.a = 0;
        this.selectedFrustum = new FocusGizmo(cameraComponent, this.layer);
        this.selectedFrustum.setTheme({ base: COLORS.cameraSelected });
        for (const gizmo of [this.frustums, this.selectedFrustum]) {
            gizmo.on('icon:select', (entity: Entity) => {
                // looking through a camera, its icon is at the eye, under every click
                if (entity.getPosition().distance(this.view.eye) < this.sceneRadius * 1e-4) return;
                const index = this.proxies.indexOf(entity);
                this.widgetPress = { at: performance.now(), kind: 'icon' };
                this.iconPress = { at: performance.now(), camera: index };
                if (index >= 0) callbacks.select({ kind: 'camera', index });
            });
            gizmo.on('handle:start', () => {
                this.widgetPress = { at: performance.now(), kind: 'handle' };
                releaseEditInput(this.viewer);
            });
            gizmo.on('handle:end', (entity: Entity, name: string) => this.commitCamera(entity, name));
        }

        // the shapes' handles before the move and turn handles, so a face handle under an arrow
        // takes the press: the first gizmo made claims a press on both
        this.shapes = {
            box: new BoxGizmo(cameraComponent, this.layer),
            sphere: new SphereGizmo(cameraComponent, this.layer),
            capsule: new CapsuleGizmo(cameraComponent, this.layer),
            cylinder: new CylinderGizmo(cameraComponent, this.layer),
            cone: new ConeGizmo(cameraComponent, this.layer)
        };
        this.soundSphere = new SphereGizmo(cameraComponent, this.layer);
        for (const gizmo of [this.frustums, this.selectedFrustum, ...Object.values(this.shapes), this.soundSphere]) {
            drawFillsLast(gizmo);
        }
        for (const gizmo of [...Object.values(this.shapes), this.soundSphere]) {
            gizmo.enabled = false;
            gizmo.on('handle:start', () => {
                this.widgetPress = { at: performance.now(), kind: 'handle' };
                releaseEditInput(this.viewer);
                this.sizing = true;
            });
            gizmo.on('handle:end', () => {
                this.sizing = false;
                if (gizmo === this.soundSphere) this.commitSound();
                else this.commitShape();
            });
        }
        this.translate = new TranslateGizmo(cameraComponent, this.transformLayer);
        this.rotate = new RotateGizmo(cameraComponent, this.transformLayer);
        // a node's scale is uniform: only the centre handle, as SuperSplat's editor has it
        this.scale = new ScaleGizmo(cameraComponent, this.transformLayer);
        for (const axis of ['x', 'y', 'z', 'yz', 'xz', 'xy'] as const) this.scale.setShapeEnabled(axis, false);
        this.scale.lowerBoundScale.set(1e-6, 1e-6, 1e-6);
        for (const gizmo of [this.translate, this.rotate, this.scale] as TransformGizmo[]) {
            gizmo.on('transform:start', () => {
                this.widgetPress = { at: performance.now(), kind: 'handle' };
                releaseEditInput(this.viewer);
                this.dragging = true;
            });
            gizmo.on('transform:move', () => {
                this.buildLines();
                this.syncShape();
                this.syncSound();
            });
            gizmo.on('transform:end', () => {
                this.dragging = false;
                this.commitSelection();
            });
        }
        for (const gizmo of this.gizmos()) {
            gizmo.on('render:update', () => {
                app.renderNextFrame = true;
            });
            // a handle gizmo redraws what a drag changed without asking for a frame
            gizmo.on('handle:move', () => {
                app.renderNextFrame = true;
            });
        }

        this.handles.push(
            app.on('update', () => {
                this.frameOnLoad();
                this.followBounds();
                this.readView();
            }),
            app.on('prerender', () => {
                this.sizeTransforms();
                this.drawLines();
            })
        );

        // a press on a camera's focus point, before the view's controls and the gizmos
        window.addEventListener('pointerdown', this.onFocusDown, true);
        // after the gizmos' own listeners, so a press one of them takes shows as taken
        this.canvas.addEventListener('pointerdown', this.onPointerDown);
        this.canvas.addEventListener('pointerup', this.onPointerUp);
    }

    /** Takes the document, and redraws what depends on it. */
    setDocument(doc: ExperienceSettingsV3) {
        if (doc === this.doc || this.dragging) return;
        this.doc = doc;
        const placed = this.placing && doc.elements?.volume?.[this.placing.index];
        if (this.placing && (!placed || (this.placing.shape !== null && !placed.shapes[this.placing.shape]))) {
            this.endPlace(false);
        }
        this.syncProxies();
        this.syncPlace();
        this.attachGizmo();
        this.buildLines();
        this.app.renderNextFrame = true;
    }

    /** Puts the gizmo on the selected node or camera, or on nothing. */
    setSelection(selection: EditorTarget | null) {
        const same = selection?.kind === this.selection?.kind && selection?.index === this.selection?.index;
        if (same) return;
        this.selection = selection;
        // the Place tool moves to the new selection
        this.syncPlace();
        this.attachProxies(true);
        this.attachGizmo();
        this.buildLines();
    }

    /** Switches the view between orbiting and flying, as the viewer's own controls do. */
    setCameraMode(mode: 'orbit' | 'fly') {
        this.viewer.state.cameraMode = mode;
    }

    setTool(tool: Tool | null) {
        this.tool = tool;
        this.syncPlace();
        this.attachGizmo();
    }

    /** Shows the widgets and takes the pointer, or hides them while the experience plays. */
    setEditing(editing: boolean) {
        if (editing === this.editing) return;
        this.editing = editing;
        this.layer.enabled = editing && !this.visitorView;
        this.transformLayer.enabled = this.layer.enabled;
        this.proxyRoot.enabled = editing;
        if (!editing) this.endPlaceAnnotation();
        this.syncPlace();
        this.attachGizmo();
        this.app.renderNextFrame = true;
    }

    /**
     * Says what the view shows, by kind: splats, cameras, camera paths, volumes' outlines, sounds'
     * spheres, annotations and the grid. A selected volume or sound always shows its gizmo.
     *
     * @param shown - Each kind, shown or not.
     */
    setShown(shown: Shown) {
        this.shown = shown;
        this.showHidden();
    }

    /**
     * Hides nodes in the view, with everything under them: their splats, cameras, paths, volumes
     * and annotations.
     *
     * @param nodes - The nodes.
     */
    setHidden(nodes: readonly number[]) {
        this.hiddenNodes = nodes;
        this.showHidden();
    }

    // What the view hides, in the viewer and in the widgets
    private showHidden() {
        if (this.destroyed) return;
        const { splats, annotations } = this.shown;
        setEditHidden(this.viewer, { nodes: this.hiddenNodes, splats: !splats, annotations: !annotations });
        this.attachProxies(true);
        this.buildLines();
        this.app.renderNextFrame = true;
    }

    // Whether a node shows in the view: neither it nor a node above it hidden
    private nodeShown(node: number) {
        return node < (this.doc?.nodes.length ?? 0) && this.scene.nodeEntity(node).enabled;
    }

    /**
     * Shows the scene as a visitor sees it, with no widgets: no grid, bounds, paths, camera
     * frustums, outlines or gizmos. The view still moves, and clicks still select.
     *
     * @param preview - Whether to preview.
     */
    setVisitorView(preview: boolean) {
        if (preview === this.visitorView) return;
        this.visitorView = preview;
        this.layer.enabled = this.editing && !preview;
        this.transformLayer.enabled = this.layer.enabled;
        this.attachProxies(true);
        this.syncPlace();
        this.attachGizmo();
        this.app.renderNextFrame = true;
    }

    /** The volume Place is armed on, or null. */
    get placingVolume() {
        return this.placing?.index ?? null;
    }

    /** The shape Place is armed on, or null (for none, or the whole volume). */
    get placingShape() {
        return this.placing?.shape ?? null;
    }

    // The Place tool on the selection, while editing with widgets: a volume, or a shape's node, put
    // down and sized as the press drags out; any other node put down where it presses. Not a camera
    private syncPlace() {
        const s = this.selection;
        const doc = this.doc;
        const on = this.tool === 'place' && this.editing && !this.visitorView && !!doc && !!s && s.kind !== 'camera';
        const shaped = on && s.kind === 'node' ? shapeOn(doc!, s.index) : null;
        const volume = on && s.kind === 'volume' ? { volume: s.index, shape: null } : shaped;
        if (!volume) this.endPlace(true);
        else if (this.placing?.index !== volume.volume || this.placing.shape !== volume.shape) this.place(volume.volume, volume.shape);
        const node = on && !volume ? s!.index : null;
        if (node === this.placingNode) return;
        if (this.placingNode === null) window.addEventListener('pointerdown', this.onPlaceNodeDown, true);
        if (node === null) window.removeEventListener('pointerdown', this.onPlaceNodeDown, true);
        this.placingNode = node;
        this.syncCursor();
    }

    // Crosshair while a press puts something down
    private syncCursor() {
        this.canvas.style.cursor = this.placing || this.placingNode !== null || this.placingAnnotation ? 'crosshair' : '';
    }

    // The Place tool on a node: a press on a splat puts it there, an annotation's a little in front
    // of the surface so its hotspot isn't buried in it, keeping its turn and scale. Taken before the
    // view's controls see it; a press on no splat leaves it be. A new annotation to put down first
    private onPlaceNodeDown = (e: PointerEvent) => {
        const node = this.placingNode;
        if (node === null || this.placingAnnotation || e.target !== this.canvas || e.button !== 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        void this.pickAt(e).then((hit) => {
            if (this.placingNode !== node || !hit || !this.doc) return;
            const annotated = this.doc.elements?.annotation?.some((a) => a.node === node);
            const eye = this.view.eye.clone();
            const point = annotated ? hit.clone().sub(eye).mulScalar(1 - SURFACE_OFFSET).add(eye) : hit;
            const entity = this.scene.nodeEntity(node);
            entity.setPosition(point);
            this.callbacks.commit({
                kind: 'node',
                index: node,
                transform: {
                    position: array(entity.getLocalPosition()),
                    rotation: array(entity.getLocalEulerAngles(), 3),
                    scale: round(entity.getLocalScale().x)
                },
                previewed: this.previewNodes?.has(node)
            });
        });
    };

    // The node Place moves: the volume's, or the shape's
    private placedNode() {
        const placing = this.placing;
        const volume = this.doc?.elements?.volume?.[placing?.index ?? -1];
        if (!placing || !volume) return undefined;
        return placing.shape === null ? volume.node : volume.shapes[placing.shape]?.node;
    }

    /**
     * Where the view looks, for something added there: its focus in a node's space (world space
     * for -1), and a size for how far away it is, in that space.
     *
     * @param node - The node, or -1.
     * @returns The point and the size.
     */
    focusIn(node: number) {
        const point = this.view.target.clone();
        let scale = 1;
        if (node >= 0) {
            const world = this.scene.nodeEntity(node).getWorldTransform();
            scale = world.getScale(worldScale).x || 1;
            new Mat4().copy(world).invert().transformPoint(point, point);
        }
        return { position: array(point), radius: Math.max((this.view.distance * 0.15) / scale, 0.01) };
    }

    // The Place tool on a volume, or one of its shapes: a press in the view puts its centre (its
    // node) on the splats under the pointer (or, over none, as far away as the view's focus), and
    // dragging out from there sizes it, keeping its proportions (a volume's shapes all together);
    // letting go commits it. Escape during the drag leaves it as it was
    private place(index: number, shape: number | null) {
        this.endPlace(true);
        const volume = this.doc?.elements?.volume?.[index];
        if (!volume || (shape !== null && !volume.shapes[shape])) return;
        this.placing = { index, shape, volume, drag: null };
        window.addEventListener('pointerdown', this.onPlaceDown, true);
        window.addEventListener('pointermove', this.onPlaceMove, true);
        window.addEventListener('pointerup', this.onPlaceUp, true);
        window.addEventListener('keydown', this.onPlaceKey, true);
        this.syncCursor();
        this.callbacks.placing?.({ volume: index, shape });
        // the shape shows its gizmo while it's placed
        this.syncShape();
    }

    /**
     * Arms putting down a new annotation: a click on a splat in the view puts it there, a little in
     * front of the surface, under the parent it was asked for, seen from the view as it is. Taken
     * before the Place tool's own press. Escape, or null, disarms it.
     *
     * @param place - What it puts down, or null to disarm.
     */
    placeAnnotation(place: AnnotationPlace | null) {
        this.endPlaceAnnotation();
        if (!place || !this.editing) return;
        this.placingAnnotation = place;
        this.placings++;
        window.addEventListener('pointerdown', this.onPlaceAnnotationDown, true);
        window.addEventListener('keydown', this.onPlaceAnnotationKey, true);
        this.syncCursor();
        this.callbacks.placingAnnotation?.(place);
    }

    // Putting down a new annotation: a press on the canvas, taken before the view's controls and the
    // gizmos see it. A press on no splat leaves it armed
    private onPlaceAnnotationDown = (e: PointerEvent) => {
        const place = this.placingAnnotation;
        if (!place || e.target !== this.canvas || e.button !== 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const armed = this.placings;
        void this.pickAt(e).then((hit) => {
            if (this.placingAnnotation !== place || this.placings !== armed || !hit || !this.doc) return;
            const eye = this.view.eye.clone();
            const point = hit.clone().sub(eye).mulScalar(1 - SURFACE_OFFSET).add(eye);
            // seen as the view sees it, orbiting at the annotation's depth
            const forward = this.view.target.clone().sub(eye).normalize();
            const target = forward.clone().mulScalar(forward.dot(point.clone().sub(eye))).add(eye);
            this.callbacks.commit({
                kind: 'annotation-placed',
                parent: place.parent,
                position: array(point),
                view: { position: array(eye), target: array(target) }
            });
            this.endPlaceAnnotation();
        });
    };

    private onPlaceAnnotationKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        this.endPlaceAnnotation();
    };

    private endPlaceAnnotation() {
        if (!this.placingAnnotation) return;
        this.placingAnnotation = null;
        window.removeEventListener('pointerdown', this.onPlaceAnnotationDown, true);
        window.removeEventListener('keydown', this.onPlaceAnnotationKey, true);
        this.syncCursor();
        this.callbacks.placingAnnotation?.(null);
    }

    /**
     * Moves the view to look from a point at another, both in a node's space, as an annotation is
     * seen.
     *
     * @param node - The node.
     * @param view - The eye and the point it looks at.
     * @param fov - The field of view, degrees.
     */
    lookFrom(node: number, view: { position: readonly number[]; target: readonly number[] }, fov: number) {
        this.look(this.scene.toWorld(node, view.position), this.scene.toWorld(node, view.target), fov);
    }

    /**
     * Previews an animation at a time: the viewer shows its values, and the cameras and nodes it
     * moves are shown at their poses and transforms then; null shows the document again. Moving a
     * camera or node shown so reports where it was moved to as previewed: it changes the
     * animation, not the camera or node. Does nothing once the editor is destroyed, as the viewer
     * goes with it.
     *
     * @param preview - The animation's index, the time on its clock, the poses of the cameras it
     * moves (by camera index, in their node's parent's space), the transforms of the nodes it moves (by
     * node index, in their parent's space) and the camera the view looks through, whose fade the
     * frame shows (null for none); or null.
     */
    setPreview(
        preview: {
            animation: number;
            time: number;
            poses: ReadonlyMap<number, CameraPose>;
            nodes: ReadonlyMap<number, Required<Transform>>;
            through: number | null;
        } | null
    ) {
        if (this.destroyed || (!preview && !this.preview)) return;
        previewAnimation(this.viewer, preview?.animation ?? null, preview?.time ?? 0, preview?.through ?? null);
        this.preview = preview?.poses ?? null;
        this.previewNodes = preview?.nodes ?? null;
        // the viewer placed them; a node changed and not keyed is shown at its change
        for (const [index, { position, rotation, scale }] of preview?.nodes ?? []) {
            const entity = this.scene.nodeEntity(index);
            entity.setLocalPosition(position[0], position[1], position[2]);
            entity.setLocalEulerAngles(rotation[0], rotation[1], rotation[2]);
            entity.setLocalScale(scale, scale, scale);
        }
        this.syncProxies();
        this.attachGizmo();
        this.app.renderNextFrame = true;
    }

    /**
     * Moves the view to look through a camera, at its own pose or another, as one previewed.
     *
     * @param index - The camera's index.
     * @param pose - The pose to look through, in its node's parent's space; the camera's own when
     * not given.
     */
    lookThrough(index: number, pose?: CameraPose) {
        const own = this.doc && cameraPose(this.doc, index);
        if (!own) return;
        const { position, lookAt, fov } = pose ?? own;
        const space = this.poseNode(index);
        this.look(this.scene.toWorld(space, position), this.scene.toWorld(space, lookAt), fov);
        this.setThrough(index);
    }

    /** Stops looking through a camera, wherever the view is: its look and fade no longer show. */
    stopLookingThrough() {
        this.setThrough(null);
    }

    // The camera the view is looking through, whose look and fade the viewer shows, until the view
    // leaves its eye or turns away, or it's stopped
    private through: number | null = null;

    private setThrough(index: number | null) {
        if (index === this.through || this.destroyed) return;
        this.through = index;
        setViewThrough(this.viewer, index);
    }

    // Whether the view is at a camera's eye, looking its way
    private atEye(index: number) {
        const pose = this.preview?.get(index) ?? (this.doc && cameraPose(this.doc, index));
        if (!pose) return false;
        const space = this.poseNode(index);
        const eye = this.scene.toWorld(space, pose.position);
        const ahead = this.scene.toWorld(space, pose.lookAt).sub(eye).normalize();
        const view = this.view.target.clone().sub(this.view.eye).normalize();
        return eye.distance(this.view.eye) < this.sceneRadius * 1e-4 && ahead.dot(view) > 0.9999;
    }

    /**
     * The view's pose, in a node's space, as a camera on a child of that node would take it.
     *
     * @param node - The node, or -1 for world space.
     * @returns The pose.
     */
    viewPose(node: number): CameraPose {
        return getViewPose(this.viewer, node >= 0 ? node : undefined);
    }

    // the node a camera's pose is in (its node's parent), undefined at the top level
    private poseNode(index: number) {
        const space = this.doc ? poseSpace(this.doc, index) : -1;
        return space >= 0 ? space : undefined;
    }

    /**
     * Frames the selection, by what it holds where it holds something, or the whole scene.
     *
     * @param splat - A splat element to frame instead, by its bounds: the viewport doesn't select
     * those, the outliner does.
     * @param below - A node's children too: what's on the nodes below it, not just on it.
     */
    focus(splat?: number, below = false) {
        const bounds = this.viewer.sceneBounds;
        const selected = this.selectedEntity();
        const held = splat !== undefined ? this.splatBoxes()[splat] : this.selectionBounds(below);
        if (held) {
            this.frame(held.center, held.halfExtents.length());
        } else if (this.selection?.kind === 'camera') {
            this.frameCamera(this.selection.index);
        } else if (selected) {
            // a node holding nothing shown: its place, with room around
            this.frame(selected.getPosition(), this.room());
        } else if (bounds) {
            this.frame(new Vec3(bounds.center[0], bounds.center[1], bounds.center[2]), Math.hypot(...bounds.halfExtents));
        }
    }

    // Frames a camera, as focus frames a selected one
    private frameCamera(index: number) {
        const around = this.cameraAround(index);
        if (around) this.frame(around.center, around.radius);
    }

    // The space a camera's widget takes, to frame it: about its frustum, with room around
    private cameraAround(index: number) {
        const proxy = this.proxies[index];
        if (!proxy) return null;
        const center = proxy.forward.clone().mulScalar(this.frustumDepth() * 0.5).add(proxy.getPosition());
        return { center, radius: this.room() };
    }

    // The room framed around a small thing (a camera, an annotation's hotspot, an empty node): a
    // few camera frustums' worth
    private room() {
        return this.frustumDepth() * 2;
    }

    destroy() {
        this.destroyed = true;
        this.handles.forEach((h) => h.off());
        this.canvas.removeEventListener('dblclick', this.onDoubleClick);
        this.canvas.removeEventListener('pointerdown', this.onPointerDown);
        this.canvas.removeEventListener('pointerup', this.onPointerUp);
        window.removeEventListener('pointerdown', this.onFocusDown, true);
        window.removeEventListener('pointermove', this.onFocusMove, true);
        window.removeEventListener('pointerup', this.onFocusUp, true);
        this.endPlace(true);
        this.endPlaceAnnotation();
        window.removeEventListener('pointerdown', this.onPlaceNodeDown, true);
        for (const gizmo of this.gizmos()) gizmo.destroy();
        this.proxyRoot.destroy();
        this.app.scene.layers.remove(this.layer);
        this.app.scene.layers.remove(this.transformLayer);
    }

    // The move and turn handles a constant size on the screen, as SuperSplat's editor sizes them
    private sizeTransforms() {
        const { clientWidth, clientHeight } = this.canvas;
        const size = 1200 / Math.max(clientWidth, clientHeight, 1);
        if (this.translate.size === size) return;
        this.translate.size = size;
        this.rotate.size = size;
        this.scale.size = size;
    }

    // A click chooses a camera whose frustum it is on, a shape or sound whose outline it is on,
    // else the node of the mesh or splat under the pointer, the nearer, else nothing
    private async click(e: MouseEvent) {
        const clicked = ++this.clicks;
        const key = this.keyAt(e);
        if (key) {
            this.callbacks.seek?.(key.animation, key.time);
            return;
        }
        const camera = this.cameraAt(e);
        if (camera >= 0) {
            this.callbacks.select({ kind: 'camera', index: camera });
            return;
        }
        const shape = this.shapeAt(e);
        if (shape >= 0) {
            this.callbacks.select({ kind: 'node', index: shape });
            return;
        }
        const sound = this.soundAt(e);
        if (sound >= 0) {
            this.callbacks.select({ kind: 'sound', index: sound });
            return;
        }
        const mesh = this.meshAt(e);
        const point = await this.pickAt(e);
        if (clicked !== this.clicks || !this.editing) return;
        const eye = this.scene.camera.getPosition();
        if (mesh && (!point || mesh.distance < point.distance(eye))) {
            this.callbacks.select({ kind: 'node', index: mesh.node });
            return;
        }
        const splat = point ? this.splatAt(point) : -1;
        const node = splat >= 0 ? this.doc?.elements?.splat?.[splat]?.node : undefined;
        this.callbacks.select(node !== undefined ? { kind: 'node', index: node } : null);
    }

    // A double-click on a camera's icon or frustum frames it (the first click selected it); on a
    // gizmo's handle, nothing; elsewhere, the view turns where it stands to face the point of the
    // splats under the pointer, and orbits it, as the viewer's double-click does; or stays as it is
    // if there are none there
    private async doubleClick(e: MouseEvent) {
        if (!this.editing || e.button !== 0) return;
        // the camera pressed, not the selection, which reaches the editor after the first click
        const icon = this.iconPress;
        if (icon && performance.now() - icon.at < WIDGET_PRESS_MS) {
            this.frameCamera(icon.camera);
            return;
        }
        const press = this.widgetPress;
        if (press && performance.now() - press.at < WIDGET_PRESS_MS) return;
        const camera = this.cameraAt(e);
        if (camera >= 0) {
            this.frameCamera(camera);
            return;
        }
        const point = await this.pickAt(e);
        if (point && this.editing) this.face(point);
    }

    // Which splat a picked point is on: the picker gives a point, not a splat, so the one whose
    // bounds hold it, the smallest if several do, else the one whose bounds come nearest. -1 if
    // no splat has loaded
    private splatAt(point: Vec3) {
        let best = -1;
        let bestScore = Infinity;
        this.splatBoxes().forEach((box, index) => {
            if (!box) return;
            const min = box.getMin();
            const max = box.getMax();
            const outside = Math.hypot(
                Math.max(min.x - point.x, 0, point.x - max.x),
                Math.max(min.y - point.y, 0, point.y - max.y),
                Math.max(min.z - point.z, 0, point.z - max.z)
            );
            const { x, y, z } = box.halfExtents;
            // inside, the smallest volume wins; outside, the nearest, after every box inside
            const score = outside > 0 ? 1e30 + outside : x * y * z;
            if (score < bestScore) {
                bestScore = score;
                best = index;
            }
        });
        return best;
    }

    // The node of the shown mesh whose drawn parts' bounds the pointer's ray meets first, and how
    // far along the ray, or null
    private meshAt(e: MouseEvent) {
        const view = this.scene.camera.camera!;
        const rect = this.canvas.getBoundingClientRect();
        const near = view.screenToWorld(e.clientX - rect.left, e.clientY - rect.top, view.nearClip, new Vec3());
        const far = view.screenToWorld(e.clientX - rect.left, e.clientY - rect.top, view.farClip, new Vec3());
        const ray = new Ray(near, far.sub(near).normalize());
        const eye = this.scene.camera.getPosition();
        const hit = new Vec3();
        let best: { node: number; distance: number } | null = null;
        (this.doc?.elements?.mesh ?? []).forEach(({ node }, index) => {
            if (!this.nodeShown(node)) return;
            for (const box of this.meshBoxes(index)) {
                if (!box.intersectsRay(ray, hit)) continue;
                const distance = hit.distance(eye);
                if (!best || distance < best.distance) best = { node, distance };
            }
        });
        return best as { node: number; distance: number } | null;
    }

    // A mesh element's drawn parts' bounds in world space, none while it loads
    private meshBoxes(index: number): BoundingBox[] {
        const entity = this.scene.meshEntity(index);
        if (!entity) return [];
        return entity.findComponents('render').flatMap((render) =>
            (render as RenderComponent).meshInstances.map((instance) => instance.aabb.clone())
        );
    }

    // Each splat element's bounds in world space, or null while it loads
    private splatBoxes(): (BoundingBox | null)[] {
        return (this.doc?.elements?.splat ?? []).map((_, index) => {
            const entity = this.scene.splatEntity(index);
            const aabb = entity?.gsplat?.customAabb;
            if (!entity || !aabb) return null;
            const box = new BoundingBox();
            box.setFromTransformedAabb(aabb, entity.getWorldTransform());
            return box;
        });
    }

    // What the selection holds, in world space: a volume's shape; for a node, everything on it, and
    // below it too when asked (its splats, meshes, volumes' shapes, cameras' widgets and annotations'
    // hotspots). Null for a camera, or a node holding none of them
    private selectionBounds(below: boolean): BoundingBox | null {
        const s = this.selection;
        const doc = this.doc;
        if (!s || !doc || s.kind === 'camera') return null;
        const shapes = (doc.elements?.volume ?? []).map((volume) => volume.shapes);
        const outline = (shape: VolumeShape) =>
            volumeLines(shape, this.scene.nodeEntity(shape.node).getWorldTransform());
        let points: Vec3[];
        if (s.kind === 'volume') {
            points = (shapes[s.index] ?? []).flatMap(outline);
        } else {
            const nodes = new Set(below ? subtree(doc, s.index) : [s.index]);
            const on = (list: readonly { node: number }[] | undefined) =>
                (list ?? []).flatMap((e, i) => (nodes.has(e.node) ? [i] : []));
            points = [
                ...on(doc.elements?.splat).flatMap((i) => {
                    const box = this.splatBoxes()[i];
                    return box ? [box.getMin(), box.getMax()] : [];
                }),
                ...on(doc.elements?.mesh).flatMap((i) => this.meshBoxes(i).flatMap((box) => [box.getMin(), box.getMax()])),
                ...shapes.flat().flatMap((shape) => (nodes.has(shape.node) ? outline(shape) : [])),
                ...on(doc.elements?.camera).flatMap((i) => {
                    const around = this.cameraAround(i);
                    if (!around) return [];
                    const { center, radius } = around;
                    return [center.clone().subScalar(radius), center.clone().addScalar(radius)];
                }),
                // an annotation's hotspot, at its node's origin, with room around
                ...on(doc.elements?.annotation).flatMap((i) => {
                    const at = this.scene.nodeEntity(doc.elements!.annotation![i].node).getPosition();
                    return [at.clone().subScalar(this.room()), at.clone().addScalar(this.room())];
                }),
                // a sound: a 3D one's sphere, another at its node with room around
                ...(doc.elements?.sound ?? []).flatMap(({ node, distance }) => {
                    if (node === undefined || !nodes.has(node)) return [];
                    const entity = this.scene.nodeEntity(node);
                    const at = entity.getPosition();
                    const r = distance === undefined ? this.room() : distance * entity.getWorldTransform().getScale(worldScale).x;
                    return [at.clone().subScalar(r), at.clone().addScalar(r)];
                })
            ];
        }
        if (!points.length) return null;
        const box = new BoundingBox();
        box.setMinMax(
            points.reduce((m, p) => m.min(p), points[0].clone()),
            points.reduce((m, p) => m.max(p), points[0].clone())
        );
        return box;
    }

    // The widgets follow the scene's bounds as splats load, go and move
    private followBounds() {
        const bounds = this.viewer.sceneBounds;
        if (!this.framed || bounds === this.bounds) return;
        this.bounds = bounds;
        if (bounds) this.sceneRadius = Math.hypot(...bounds.halfExtents);
        this.syncProxies();
        this.buildLines();
    }

    // The point of the splats under the pointer, or null
    private pickAt(e: MouseEvent) {
        const rect = this.canvas.getBoundingClientRect();
        return pick(this.viewer, (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height);
    }

    // The camera whose frustum's lines pass nearest the pointer, within a few pixels, or -1
    private cameraAt(e: MouseEvent) {
        const view = this.scene.camera.camera!;
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const transform = new Mat4();
        let best = -1;
        let bestDistance = LINE_HIT_PX;
        this.proxies.forEach((proxy, index) => {
            if (!this.cameraShown(index)) return;
            transform.setTRS(proxy.getPosition(), proxy.getRotation(), Vec3.ONE);
            const toScreen = (local: Vec3) => view.worldToScreen(transform.transformPoint(local, new Vec3()), new Vec3());
            const corners = proxy.camera!.camera.getFrustumCorners();
            const screen = corners.map(toScreen);
            // the up triangle on the near plane's top edge, as the gizmo draws it: a press in it
            // chooses the camera too
            const [c0, c1, c2] = corners;
            const halfWidth = 0.5 * (c2.x - c1.x);
            const height = 0.5 * (c1.y - c0.y);
            const mid = new Vec3().add2(c1, c2).mulScalar(0.5);
            const triangle = [
                new Vec3(mid.x - 0.4 * halfWidth, mid.y, mid.z),
                new Vec3(mid.x + 0.4 * halfWidth, mid.y, mid.z),
                new Vec3(mid.x, mid.y + 0.6 * height, mid.z)
            ].map(toScreen);
            if (triangle.every((p) => p.z > 0) && inTriangle(x, y, triangle[0], triangle[1], triangle[2])) {
                bestDistance = 0;
                best = index;
                return;
            }
            for (let i = 0; i < FRUSTUM_EDGES.length; i += 2) {
                const a = screen[FRUSTUM_EDGES[i]];
                const b = screen[FRUSTUM_EDGES[i + 1]];
                // an edge reaching behind the eye doesn't draw where it projects
                if (a.z <= 0 || b.z <= 0) continue;
                const distance = segmentDistance(x, y, a, b);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = index;
                }
            }
        });
        return best;
    }

    // A camera's focus point in world space, as it's dragged or as the document has it
    private focusPoint(index: number) {
        const proxy = this.proxies[index];
        const distance = this.focusDrag?.index === index ? this.focusDrag.distance : (this.focusDistances[index] ?? 1);
        return proxy.forward.clone().mulScalar(distance).add(proxy.getPosition());
    }

    // The selected camera, when its focus point is under the pointer, within a few pixels, or -1.
    // Only the selected camera's: cameras focus on what they look at, where clicks select splats
    private focusAt(e: PointerEvent) {
        const index = this.selection?.kind === 'camera' ? this.selection.index : -1;
        if (index < 0 || !this.proxies[index] || !this.cameraShown(index)) return -1;
        // a camera looking at a node focuses on it, which moves by its own gizmo
        if (this.doc?.nodes[this.doc.elements!.camera![index].node]?.lookAt) return -1;
        const view = this.scene.camera.camera!;
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const at = (p: Vec3) => {
            const s = view.worldToScreen(p, new Vec3());
            return s.z > 0 ? Math.hypot(s.x - x, s.y - y) : Infinity;
        };
        // seen along its view, the point sits on the camera's icon, which keeps the press
        const onIcon = at(this.proxies[index].getPosition()) < FOCUS_HIT_PX * 3;
        return at(this.focusPoint(index)) < FOCUS_HIT_PX && !onIcon ? index : -1;
    }

    // Dragging the selected camera's focus: a press on its point, taken before the view's controls
    // sees it, slides the point along its view to where the pointer's ray passes nearest; letting
    // go commits it
    private onFocusDown = (e: PointerEvent) => {
        if (e.target !== this.canvas || e.button !== 0 || !this.editing || this.visitorView) return;
        if (this.placing || this.placingAnnotation) return;
        const index = this.focusAt(e);
        if (index < 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        releaseEditInput(this.viewer);
        this.focusDrag = { index, id: e.pointerId, distance: this.focusDistances[index] };
        window.addEventListener('pointermove', this.onFocusMove, true);
        window.addEventListener('pointerup', this.onFocusUp, true);
    };

    private onFocusMove = (e: PointerEvent) => {
        const drag = this.focusDrag;
        if (!drag || e.pointerId !== drag.id) return;
        e.stopImmediatePropagation();
        const rect = this.canvas.getBoundingClientRect();
        const view = this.scene.camera.camera!;
        const near = view.screenToWorld(e.clientX - rect.left, e.clientY - rect.top, view.nearClip, new Vec3());
        const far = view.screenToWorld(e.clientX - rect.left, e.clientY - rect.top, view.farClip, new Vec3());
        // the point on the camera's view nearest the pointer's ray
        const proxy = this.proxies[drag.index];
        const origin = proxy.getPosition();
        const dir = proxy.forward;
        const ray = far.sub(near).normalize();
        const w = origin.clone().sub(near);
        const b = dir.dot(ray);
        const denom = 1 - b * b;
        if (denom < 1e-6) return;
        const t = (b * ray.dot(w) - dir.dot(w)) / denom;
        drag.distance = Math.max(t, this.sceneRadius * 1e-3);
        this.app.renderNextFrame = true;
    };

    private onFocusUp = (e: PointerEvent) => {
        const drag = this.focusDrag;
        if (!drag || e.pointerId !== drag.id) return;
        e.stopImmediatePropagation();
        window.removeEventListener('pointermove', this.onFocusMove, true);
        window.removeEventListener('pointerup', this.onFocusUp, true);
        this.focusDrag = null;
        if (Math.abs(drag.distance - this.focusDistances[drag.index]) > 1e-6) {
            this.focusDistances[drag.index] = drag.distance;
            this.commitCamera(this.proxies[drag.index], 'focus', drag.distance);
        }
        this.app.renderNextFrame = true;
    };

    // The camera key whose frustum passes nearest the pointer, within a few pixels, or null
    private keyAt(e: MouseEvent) {
        const view = this.scene.camera.camera!;
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        let best: { animation: number; time: number } | null = null;
        let bestDistance = LINE_HIT_PX;
        for (const key of this.keyFrustums) {
            const screen = key.points.map((p) => view.worldToScreen(p, new Vec3()));
            for (let i = 0; i < screen.length; i += 2) {
                const a = screen[i];
                const b = screen[i + 1];
                if (a.z <= 0 || b.z <= 0) continue;
                const distance = segmentDistance(x, y, a, b);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = key;
                }
            }
        }
        return best;
    }

    // The node of the shape whose outline passes nearest the pointer, within a few pixels, or -1.
    // A hidden outline can't be clicked
    private shapeAt(e: MouseEvent) {
        return this.outlineAt(
            e,
            this.volumeOutlines().map(({ node, points }) => ({ at: node, points }))
        );
    }

    // The sound whose sphere passes nearest the pointer, within a few pixels, or -1
    private soundAt(e: MouseEvent) {
        return this.outlineAt(
            e,
            this.soundOutlines().map(({ index, points }) => ({ at: index, points }))
        );
    }

    // Of outlines, the one passing nearest the pointer, within a few pixels: what it stands for, or -1
    private outlineAt(e: MouseEvent, outlines: { at: number; points: Vec3[] }[]) {
        const view = this.scene.camera.camera!;
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        let best = -1;
        let bestDistance = LINE_HIT_PX;
        outlines.forEach(({ at, points }) => {
            const screen = points.map((p) => view.worldToScreen(p, new Vec3()));
            for (let i = 0; i < screen.length; i += 2) {
                const a = screen[i];
                const b = screen[i + 1];
                if (a.z <= 0 || b.z <= 0) continue;
                const distance = segmentDistance(x, y, a, b);
                if (distance < bestDistance) {
                    bestDistance = distance;
                    best = at;
                }
            }
        });
        return best;
    }

    // The 3D sound the sphere gizmo sizes: the first on the selected node; -1 for none
    private sizedSound() {
        const s = this.selection;
        if (s?.kind !== 'node') return -1;
        return (this.doc?.elements?.sound ?? []).findIndex((sound) => sound.node === s.index && sound.distance !== undefined);
    }

    // Each 3D sound's sphere and the cross at its source, while sounds show: the one its gizmo
    // draws has only the cross
    private soundOutlines() {
        const sized = this.sizedSound();
        const size = this.room() * SOURCE_SHARE;
        return (this.doc?.elements?.sound ?? []).flatMap((sound, index) => {
            const { node, distance } = sound;
            if (node === undefined || distance === undefined || !this.nodeShown(node)) return [];
            if (!this.shown.sounds && index !== sized) return [];
            const transform = this.scene.nodeEntity(node).getWorldTransform();
            const c = transform.getTranslation(new Vec3());
            const cross = [
                new Vec3(c.x - size, c.y, c.z), new Vec3(c.x + size, c.y, c.z),
                new Vec3(c.x, c.y - size, c.z), new Vec3(c.x, c.y + size, c.z),
                new Vec3(c.x, c.y, c.z - size), new Vec3(c.x, c.y, c.z + size)
            ];
            const sphere = index === sized ? [] : volumeLines({ shape: 'sphere', radius: distance }, transform);
            return [{ index, points: [...cross, ...sphere] }];
        });
    }

    // The engine's sphere gizmo on the sized sound, at its node and its distance; none for another
    // selection, or playing
    private syncSound() {
        const index = this.sizedSound();
        const sound = this.doc?.elements?.sound?.[index];
        this.soundSphere.enabled = this.editing && !this.visitorView && !!sound;
        if (!sound || sound.node === undefined || this.sizing) return;
        const entity = this.scene.nodeEntity(sound.node);
        this.soundSphere.position.copy(entity.getPosition());
        this.soundSphere.rotation.copy(entity.getRotation());
        this.soundSphere.radius = sound.distance! * entity.getWorldTransform().getScale(worldScale).x;
        this.app.renderNextFrame = true;
    }

    // The sound's sphere let go: its distance, back in its node's space
    private commitSound() {
        const index = this.sizedSound();
        const sound = this.doc?.elements?.sound?.[index];
        if (!sound || sound.node === undefined) return;
        const s = this.scene.nodeEntity(sound.node).getWorldTransform().getScale(worldScale).x || 1;
        const distance = round(this.soundSphere.radius / s);
        if (distance > 0 && distance !== sound.distance) this.callbacks.commit({ kind: 'sound', index, distance });
    }

    // The shape the sizing gizmo shows on: the shape a selected node places, or the first shape of
    // a volume being placed; null for anything else
    private sizedShape() {
        const s = this.selection;
        const doc = this.doc;
        if (!s || !doc) return null;
        if (s.kind === 'volume') return this.placing?.index === s.index ? { volume: s.index, shape: 0 } : null;
        return s.kind === 'node' ? shapeOn(doc, s.index) : null;
    }

    // The outlines shown, each with its shape's node: every shape's while they show, but the one
    // whose gizmo draws it
    private volumeOutlines() {
        const sized = this.sizedShape();
        return (this.doc?.elements?.volume ?? []).flatMap((volume, index) =>
            this.shown.volumes
                ? volume.shapes.flatMap((shape, j) =>
                      (sized?.volume === index && sized.shape === j) || !this.nodeShown(shape.node)
                          ? []
                          : [
                                {
                                    node: shape.node,
                                    points: volumeLines(shape, this.scene.nodeEntity(shape.node).getWorldTransform())
                                }
                            ]
                  )
                : []
        );
    }

    // The engine's shape gizmo on the sized shape, at its node's place and its size (as Place
    // drags it out); none for another selection, or playing
    private syncShape() {
        const sized = this.sizedShape();
        const volume =
            sized && this.placing?.index === sized.volume
                ? this.placing.volume
                : (this.doc?.elements?.volume?.[sized?.volume ?? -1] ?? null);
        const shape = sized && volume ? volume.shapes[sized.shape] : null;
        const shown = this.editing && !this.visitorView && shape ? shape.shape : null;
        for (const [kind, gizmo] of Object.entries(this.shapes)) gizmo.enabled = kind === shown;
        if (!shape || !shown || this.sizing) return;
        const entity = this.scene.nodeEntity(shape.node);
        const s = entity.getWorldTransform().getScale(worldScale).x;
        const gizmo = this.shapes[shape.shape];
        gizmo.position.copy(entity.getPosition());
        gizmo.rotation.copy(entity.getRotation());
        if (shape.shape === 'box') {
            const box = gizmo as BoxGizmo;
            box.halfExtents.set(shape.halfExtents[0], shape.halfExtents[1], shape.halfExtents[2]).mulScalar(s);
            // a face moves the node so the opposite face stays put, unless the node places more
            box.centered = this.nodeShared(shape.node);
        } else if (shape.shape === 'sphere') {
            (gizmo as SphereGizmo).radius = shape.radius * s;
        } else {
            const shaped = gizmo as CapsuleGizmo | CylinderGizmo | ConeGizmo;
            shaped.radius = shape.radius * s;
            shaped.height = shape.height * s;
        }
        this.app.renderNextFrame = true;
    }

    // Whether a shape's node places anything else: an element, or a node below it
    private nodeShared(node: number) {
        const doc = this.doc;
        if (!doc) return false;
        if (doc.nodes[node]?.children?.length) return true;
        return Object.values(doc.elements ?? {}).some((list) =>
            (list as { node?: number }[]).some((e) => e.node === node)
        );
    }

    // A shape handle let go: the shape's new size, back in its node's space, and its node's new
    // place when a box face moved it, as one edit
    private commitShape() {
        const sized = this.sizedShape();
        const shape = this.doc?.elements?.volume?.[sized?.volume ?? -1]?.shapes[sized?.shape ?? -1];
        if (!sized || !shape) return;
        const gizmo = this.shapes[shape.shape];
        const entity = this.scene.nodeEntity(shape.node);
        const s = entity.getWorldTransform().getScale(worldScale).x || 1;
        let size: VolumeSize;
        if (shape.shape === 'box') {
            size = { shape: 'box', halfExtents: array((gizmo as BoxGizmo).halfExtents.clone().mulScalar(1 / s)) };
        } else if (shape.shape === 'sphere') {
            size = { shape: 'sphere', radius: round((gizmo as SphereGizmo).radius / s) };
        } else {
            const shaped = gizmo as CapsuleGizmo | CylinderGizmo | ConeGizmo;
            size = { shape: shape.shape, radius: round(shaped.radius / s), height: round(shaped.height / s) };
        }
        const moved = !gizmo.position.equalsApprox(entity.getPosition(), 1e-6);
        let position: [number, number, number] | undefined;
        if (moved) {
            const toParent = new Mat4().copy(entity.parent!.getWorldTransform()).invert();
            position = array(toParent.transformPoint(gizmo.position, new Vec3()));
        }
        const { node: _, ...was } = shape;
        if (!moved && JSON.stringify(was) === JSON.stringify(size)) return;
        this.callbacks.commit({ kind: 'shape', volume: sized.volume, shape: sized.shape, size, position });
    }

    // Place: a press on the canvas, taken before the view's controls and the gizmos see it. A new
    // annotation to put down first
    private onPlaceDown = (e: PointerEvent) => {
        const placing = this.placing;
        if (!placing || placing.drag || this.placingAnnotation || e.target !== this.canvas || e.button !== 0) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const rect = this.canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const drag = { id: e.pointerId, x, y, last: { x, y }, centre: null, depth: 0, moved: false, ended: false };
        placing.drag = drag;
        void pick(this.viewer, x / rect.width, y / rect.height).then((hit) => {
            if (this.placing !== placing || placing.drag !== drag) return;
            const { eye } = this.view;
            const forward = this.view.target.clone().sub(eye).normalize();
            // the surface under the pointer, or as far away as the view's focus
            const centre = hit
                ? new Vec3(hit.x, hit.y, hit.z)
                : this.scene.camera.camera!.screenToWorld(x, y, this.view.distance, new Vec3());
            Object.assign(drag, { centre, depth: forward.dot(centre.clone().sub(eye)) });
            this.applyPlace();
            if (drag.ended) this.finishPlace();
        });
    };

    private onPlaceMove = (e: PointerEvent) => {
        const drag = this.placing?.drag;
        if (!drag || e.pointerId !== drag.id) return;
        e.stopImmediatePropagation();
        const rect = this.canvas.getBoundingClientRect();
        drag.last = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        if (Math.hypot(drag.last.x - drag.x, drag.last.y - drag.y) > CLICK_SLOP) drag.moved = true;
        this.applyPlace();
    };

    private onPlaceUp = (e: PointerEvent) => {
        const drag = this.placing?.drag;
        if (!drag || e.pointerId !== drag.id) return;
        e.stopImmediatePropagation();
        drag.ended = true;
        // a pick still on its way finishes when it lands
        if (drag.centre) this.finishPlace();
    };

    // Escape during a drag leaves the volume as it was, the tool still on it; otherwise it's the
    // keyboard's, which puts the tool down
    private onPlaceKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || !this.placing?.drag) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        this.endPlace(true);
        this.syncPlace();
    };

    // The placed node at the centre, and the size from how far the pointer has been dragged out,
    // at the centre's depth
    private applyPlace() {
        const placing = this.placing;
        const volume = this.doc?.elements?.volume?.[placing?.index ?? -1];
        const node = this.placedNode();
        const drag = placing?.drag;
        if (!placing || !volume || node === undefined || !drag?.centre) return;
        const entity = this.scene.nodeEntity(node);
        entity.setPosition(drag.centre);
        placing.volume = volume;
        if (drag.moved) {
            const cursor = this.scene.camera.camera!.screenToWorld(drag.last.x, drag.last.y, drag.depth, new Vec3());
            const radius = cursor.distance(drag.centre) / (entity.getWorldTransform().getScale(worldScale).x || 1);
            // a volume's shapes grow together, the first setting the scale; a shape alone
            const sized = placing.shape ?? 0;
            const reference = volumeRadius(volume.shapes[sized]);
            if (radius > 0 && reference > 0) {
                placing.volume = {
                    ...volume,
                    shapes: volume.shapes.map((shape, j) =>
                        placing.shape === null || j === sized ? scaleVolume(shape, radius / reference) : shape
                    )
                };
            }
        }
        this.syncShape();
        this.app.renderNextFrame = true;
    }

    // The placement, as one edit
    private finishPlace() {
        const placing = this.placing;
        const node = this.placedNode();
        if (!placing || node === undefined) return;
        const position = array(this.scene.nodeEntity(node).getLocalPosition());
        if (placing.shape === null) {
            this.callbacks.commit({
                kind: 'volume',
                index: placing.index,
                volume: placing.volume,
                position,
                placed: true
            });
        } else {
            const { node: _, ...size } = placing.volume.shapes[placing.shape];
            this.callbacks.commit({
                kind: 'shape',
                volume: placing.index,
                shape: placing.shape,
                size,
                position,
                placed: true
            });
        }
        this.endPlace(false);
        // the tool stays on it, for another press
        this.syncPlace();
    }

    // Place disarmed; `revert` puts the volume's node back where the document has it
    private endPlace(revert: boolean) {
        const placing = this.placing;
        if (!placing) return;
        const node = this.placedNode();
        this.placing = null;
        window.removeEventListener('pointerdown', this.onPlaceDown, true);
        window.removeEventListener('pointermove', this.onPlaceMove, true);
        window.removeEventListener('pointerup', this.onPlaceUp, true);
        window.removeEventListener('keydown', this.onPlaceKey, true);
        this.syncCursor();
        if (revert && node !== undefined && placing.drag?.centre) {
            const { position = [0, 0, 0] } = this.previewNodes?.get(node) ?? this.doc?.nodes[node]?.transform ?? {};
            this.scene.nodeEntity(node).setLocalPosition(position[0], position[1], position[2]);
        }
        this.callbacks.placing?.(null);
        this.syncShape();
        this.app.renderNextFrame = true;
    }

    // every gizmo the editor made
    private gizmos(): Gizmo[] {
        return [
            this.frustums,
            this.selectedFrustum,
            this.translate,
            this.rotate,
            this.scale,
            ...Object.values(this.shapes),
            this.soundSphere
        ];
    }

    // The view as the viewer has it this frame, while editing. Moving it leaves the camera it looked
    // through, and shows a camera whose eye it left
    private readView() {
        if (!this.viewer.state.loaded || !this.editing) return;
        const { position, lookAt, fov } = getViewPose(this.viewer);
        const { view } = this;
        const eye = new Vec3(position[0], position[1], position[2]);
        const target = new Vec3(lookAt[0], lookAt[1], lookAt[2]);
        if (eye.equals(view.eye) && target.equals(view.target) && fov === view.fov) return;
        view.eye.copy(eye);
        view.target.copy(target);
        view.distance = eye.distance(target);
        view.fov = fov;
        if (this.through !== null && !this.atEye(this.through)) this.setThrough(null);
        this.attachProxies();
    }

    // Cuts the view to look from a point at another, and orbit it, world space
    private look(eye: Vec3, target: Vec3, fov = this.view.fov) {
        setEditView(this.viewer, array(eye, 6), array(target, 6), fov);
        this.readView();
    }

    // Turns the view where it stands to face a point, gliding, and orbits it
    private face(target: Vec3) {
        const { eye, fov } = this.view;
        this.viewer.state.cameraMode = 'orbit';
        setEditView(this.viewer, array(eye, 6), array(target, 6), fov, true);
    }

    // Glides the view to orbit a point, keeping its direction, from a distance
    private glideTo(target: Vec3, distance: number) {
        const { eye, fov } = this.view;
        const back = eye.clone().sub(this.view.target).normalize().mulScalar(distance);
        this.viewer.state.cameraMode = 'orbit';
        setEditView(this.viewer, array(target.clone().add(back), 6), array(target, 6), fov, true);
    }

    // Frames a sphere, keeping the direction of view
    private frame(center: Vec3, radius: number) {
        this.glideTo(center, Math.max(radius, 1e-3) / Math.sin((this.view.fov * Math.PI) / 360));
    }

    // The first view, once the splat's bounds are known: through the start camera, else framing
    // the splat as the viewer would
    private frameOnLoad() {
        const bounds = this.viewer.sceneBounds;
        if (this.framed || !bounds || !this.doc) return;
        this.framed = true;
        this.bounds = bounds;
        const center = new Vec3(bounds.center[0], bounds.center[1], bounds.center[2]);
        const radius = Math.hypot(...bounds.halfExtents);
        this.sceneRadius = radius;
        this.syncProxies();
        this.buildLines();
        this.startView(center, radius);
    }

    /** Glides the view back to orbit the origin, as SuperSplat's editor resets its camera: from a unit away, 45° round and 10° up. */
    resetCamera() {
        const azimuth = (-45 * Math.PI) / 180;
        const elevation = (-10 * Math.PI) / 180;
        const eye = new Vec3(Math.sin(azimuth) * Math.cos(elevation), -Math.sin(elevation), Math.cos(azimuth) * Math.cos(elevation));
        this.viewer.state.cameraMode = 'orbit';
        setEditView(this.viewer, array(eye, 6), [0, 0, 0], this.view.fov, true);
    }

    // The first view: through the start camera, else framing the scene, about its center and radius,
    // as the viewer would
    private startView(center: Vec3, radius: number) {
        const start = this.doc?.start?.camera;
        if (start !== undefined && this.doc?.elements?.camera?.[start]) {
            this.lookThrough(start);
            return;
        }
        const eye = new Vec3(2, 1, 2)
            .normalize()
            .mulScalar(radius / Math.sin((85 * Math.PI) / 360))
            .add(center);
        this.look(eye, center, 85);
    }

    // A proxy entity per document camera, at its pose in world space
    private syncProxies() {
        const cameras = this.doc?.elements?.camera ?? [];
        const depth = this.frustumDepth();
        const radius = this.sceneRadius;
        while (this.proxies.length < cameras.length) {
            const entity = new Entity(`camera ${this.proxies.length}`);
            // drawn 16:9, its fov across, as a landscape screen shows it: not the edit viewport's shape
            entity.addComponent('camera', { enabled: false, aspectRatioMode: ASPECT_MANUAL, aspectRatio: 16 / 9, horizontalFov: true });
            this.proxyRoot.addChild(entity);
            this.proxies.push(entity);
        }
        for (const removed of this.proxies.splice(cameras.length)) removed.destroy();
        cameras.forEach((_, i) => {
            const entity = this.proxies[i];
            const pose = this.preview?.get(i) ?? cameraPose(this.doc!, i)!;
            const space = this.poseNode(i);
            const eye = this.scene.toWorld(space, pose.position);
            const at = this.scene.toWorld(space, pose.lookAt);
            entity.setPosition(eye);
            if (!eye.equalsApprox(at, 1e-6)) entity.lookAt(at);
            // a camera looking at a node turns as the viewer turns its node, its roll with it
            const node = this.doc!.elements!.camera![i].node;
            if (this.doc!.nodes[node]?.lookAt) entity.setRotation(this.scene.nodeEntity(node).getRotation());
            const component = entity.camera!;
            component.fov = pose.fov;
            // a small frustum of its own size; the focus, the point it looks at and orbits, apart
            // the near plane well out, so the up triangle on its top edge shows, and takes a press
            component.nearClip = depth * 0.4;
            component.farClip = depth;
            this.focusDistances[i] = Math.max(eye.distance(at), radius * 1e-3);
        });
        this.attachProxies(true);
    }

    // How deep a camera's frustum is drawn
    private frustumDepth() {
        return Math.min(FRUSTUM_DEPTH, this.sceneRadius * FRUSTUM_SHARE);
    }

    // Whether a camera shows: cameras shown, and its node
    private cameraShown(index: number) {
        const camera = this.doc?.elements?.camera?.[index];
        return this.shown.cameras && !!camera && this.nodeShown(camera.node);
    }

    // The cameras on the frustum gizmos, the selected one on its own. One at the eye (looked
    // through, or resting where the one looked through is) is left out: its icon would cover the
    // view and take every press
    private attachProxies(always = false) {
        // the view is placed once before the gizmos exist
        if (!this.frustums) return;
        // at the eye by its own widget's size, not the scene's: stray splats far out stretch the
        // scene's bound, and a camera framed would then count as at the eye
        const near = this.frustumDepth() * 1e-2;
        const shown = this.visitorView
            ? []
            : this.proxies.filter(
                  (p, i) => this.cameraShown(i) && p.getPosition().distance(this.view.eye) >= near
              );
        const key = shown.map((p) => this.proxies.indexOf(p)).join();
        if (!always && key === this.attached) return;
        this.attached = key;
        const selected = this.selection?.kind === 'camera' ? this.selection.index : -1;
        const selectedProxy = this.proxies[selected];
        // attaching none keeps what was attached, so none detaches
        const place = (gizmo: CameraGizmo, nodes: Entity[]) => {
            if (!nodes.length) {
                gizmo.detach();
                return;
            }
            gizmo.attach(nodes);
            gizmo.enabled = true;
        };
        place(
            this.frustums,
            shown.filter((p) => p !== selectedProxy)
        );
        place(this.selectedFrustum, selectedProxy && shown.includes(selectedProxy) ? [selectedProxy] : []);
    }

    // The proxies on the gizmos last, by index, so a view move re-attaches only on a change
    private attached = '';

    private selectedEntity(): Entity | null {
        const s = this.selection;
        if (!s || !this.doc) return null;
        if (s.kind === 'camera') return this.proxies[s.index] ?? null;
        // a volume moves and turns with its node
        const node = s.kind === 'volume' ? this.doc.elements?.volume?.[s.index]?.node : s.index;
        return node !== undefined && node < this.doc.nodes.length ? this.scene.nodeEntity(node) : null;
    }

    private attachGizmo() {
        const entity = this.editing && !this.visitorView ? this.selectedEntity() : null;
        // a camera has no scale
        const tool = this.tool === 'scale' && this.selection?.kind === 'camera' ? null : this.tool;
        const gizmos = { translate: this.translate, rotate: this.rotate, scale: this.scale };
        for (const [name, gizmo] of Object.entries(gizmos)) {
            if (entity && name === tool) gizmo.attach([entity]);
            else gizmo.detach();
        }
        this.syncShape();
        this.syncSound();
        this.app.renderNextFrame = true;
    }

    // A move, turn or scale in the viewport, written back as one edit
    private commitSelection() {
        const s = this.selection;
        const entity = this.selectedEntity();
        if (!s || !entity || !this.doc) return;
        if (s.kind === 'node' || s.kind === 'volume') {
            const scale = entity.getLocalScale().x;
            const node = s.kind === 'volume' ? this.doc.elements!.volume![s.index].node : s.index;
            this.callbacks.commit({
                kind: 'node',
                index: node,
                transform: {
                    position: array(entity.getLocalPosition()),
                    rotation: array(entity.getLocalEulerAngles(), 3),
                    scale: round(scale)
                },
                previewed: this.previewNodes?.has(node)
            });
        } else {
            this.commitCamera(entity, 'pose');
        }
    }

    // A camera proxy's pose, back in its node's parent's space: the look-at point keeps its distance
    private commitCamera(entity: Entity, handle: string, focus?: number) {
        const index = this.proxies.indexOf(entity);
        const camera = this.doc && cameraPose(this.doc, index);
        if (!camera) return;
        if (handle !== 'pose' && handle !== 'fov' && handle !== 'focus') {
            this.syncProxies();
            return;
        }
        // a previewed camera moves from the pose it's shown at
        const shown = this.preview?.get(index);
        const from = shown ?? camera;
        const space = this.poseNode(index);
        const toLocal =
            space === undefined
                ? new Mat4()
                : new Mat4().copy(this.scene.nodeEntity(space).getWorldTransform()).invert();
        const eye = entity.getPosition().clone();
        // dragging the focus moves the point it looks at along the view
        const distance =
            focus ?? this.scene.toWorld(space, from.lookAt).distance(this.scene.toWorld(space, from.position));
        const at = entity.forward.clone().mulScalar(distance).add(eye);
        toLocal.transformPoint(eye, eye);
        toLocal.transformPoint(at, at);
        this.callbacks.commit({
            kind: 'camera',
            index,
            pose: { position: array(eye), lookAt: array(at), fov: round(entity.camera!.fov, 2) },
            previewed: !!shown
        });
    }

    // The lines that don't change from frame to frame: the grid, the bounds, the camera paths
    private buildLines() {
        const lines: { points: Vec3[]; color: Color }[] = [];
        const bounds = this.viewer.sceneBounds;
        const doc = this.doc;
        // a box for the selected node's splats
        const edges = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
        const boxLines = (center: ArrayLike<number>, half: ArrayLike<number>) =>
            edges.map(
                (i) =>
                    new Vec3(
                        center[0] + (i & 1 ? half[0] : -half[0]),
                        center[1] + (i & 2 ? half[1] : -half[1]),
                        center[2] + (i & 4 ? half[2] : -half[2])
                    )
            );
        const selectedNode = this.selection?.kind === 'node' ? this.selection.index : -1;
        this.splatBoxes().forEach((box, index) => {
            if (!box || doc?.elements?.splat?.[index]?.node !== selectedNode) return;
            const { center, halfExtents } = box;
            lines.push({
                points: boxLines([center.x, center.y, center.z], [halfExtents.x, halfExtents.y, halfExtents.z]),
                color: COLORS.boundsSelected
            });
        });

        if (bounds && this.shown.grid) {
            const [cx, cz] = [bounds.center[0], bounds.center[2]];
            const [hx, hz] = [bounds.halfExtents[0], bounds.halfExtents[2]];

            // the grid on y = 0, over the scene's footprint
            const extent = Math.max(hx, hz, 1e-3) * 2;
            const step = niceStep(extent * 2);
            const half = Math.ceil(extent / step) * step;
            const grid: Vec3[] = [];
            const x0 = Math.round(cx / step) * step;
            const z0 = Math.round(cz / step) * step;
            for (let v = -half; v <= half + 1e-9; v += step) {
                if (Math.abs(v + x0) > 1e-9) grid.push(new Vec3(x0 + v, 0, z0 - half), new Vec3(x0 + v, 0, z0 + half));
                if (Math.abs(v + z0) > 1e-9) grid.push(new Vec3(x0 - half, 0, z0 + v), new Vec3(x0 + half, 0, z0 + v));
            }
            lines.push({ points: grid, color: COLORS.grid });
            lines.push({ points: [new Vec3(x0 - half, 0, 0), new Vec3(x0 + half, 0, 0)], color: COLORS.axisX });
            lines.push({ points: [new Vec3(0, 0, z0 - half), new Vec3(0, 0, z0 + half)], color: COLORS.axisZ });
        }

        // the position of each track moving the selected camera's node (the camera selected, or
        // its node), over its duration, with its keys marked
        const selection = this.selection;
        const cameras = doc?.elements?.camera ?? [];
        const selectedCamera =
            selection?.kind === 'camera'
                ? selection.index
                : selection?.kind === 'node'
                  ? cameras.findIndex((c) => c.node === selection.index)
                  : -1;
        const keyFrustums: { animation: number; time: number; points: Vec3[] }[] = [];
        // as they play: a generated path's tracks made
        const animations = doc ? (doc.animations ?? []).map((a) => played(doc, a, this.viewer.sceneBounds)) : [];
        (this.shown.paths ? (doc?.animations ?? []) : []).forEach((source, animationIndex) => {
            const animation = animations[animationIndex];
            // a generated path's keys are its own, not the user's to pick: its curve alone
            const tracks = source.tracks.flatMap((authored) =>
                isKeyed(authored)
                    ? [{ track: authored, generated: false }]
                    : [madeTrack(doc!, authored, this.viewer.sceneBounds) ?? []]
                          .flat()
                          .map((track) => ({ track, generated: true }))
            );
            for (const { track, generated } of tracks) {
                if (!('node' in track.target) || !track.keyframes.values.position) continue;
                const moved = track.target.node;
                const cameraIndex = cameras.findIndex((c) => c.node === moved);
                if (cameraIndex < 0 || cameraIndex !== selectedCamera || !this.nodeShown(moved)) continue;
                const node = this.poseNode(cameraIndex);
                const times = Array.from({ length: PATH_SAMPLES + 1 }, (_, i) => (track.duration * i) / PATH_SAMPLES);
                const samples = sampleTrack(track, times).map((s) => this.scene.toWorld(node, s.position));
                const path: Vec3[] = [];
                for (let i = 1; i < samples.length; i++) path.push(samples[i - 1], samples[i]);
                lines.push({ points: path, color: COLORS.pathSelected });
                if (generated) continue;
                // a small frustum at each key, as the camera is there: a click on one goes to it
                const fov = cameras[cameraIndex].fov;
                const size = this.frustumDepth();
                const half = size * Math.tan((fov * Math.PI) / 360);
                const corners = [
                    [-1.5, -1],
                    [1.5, -1],
                    [1.5, 1],
                    [-1.5, 1]
                ].map(([x, y]) => new Vec3(x * half, y * half, -size));
                const look = new Mat4();
                // the node its node looks at, where this animation has it at each key
                const looked = doc!.nodes[moved]?.lookAt?.node;
                const lookedTrack =
                    looked === undefined
                        ? undefined
                        : animation.tracks.find(
                              (t) => 'node' in t.target && t.target.node === looked && t.keyframes.values.position
                          );
                // where it is in the world, through the node it's placed in
                const lookedSpace = looked === undefined ? undefined : doc!.nodes.findIndex((n) => n.children?.includes(looked));
                const lookedAt = (time: number) =>
                    this.scene.toWorld(
                        lookedSpace !== undefined && lookedSpace >= 0 ? lookedSpace : undefined,
                        lookedTrack
                            ? sampleTrack(lookedTrack, [time])[0].position
                            : (doc!.nodes[looked!]?.transform?.position ?? [0, 0, 0])
                    );
                sampleTrack(track, track.keyframes.times).forEach((values, k) => {
                    const eye = this.scene.toWorld(node, values.position);
                    if (looked !== undefined) {
                        look.setLookAt(eye, lookedAt(track.keyframes.times[k]), Vec3.UP);
                    } else {
                        // a rotation key, Euler degrees, or the node's own turn
                        const entity = this.scene.nodeEntity(moved);
                        const rotation = values.rotation
                            ? new Quat().setFromEulerAngles(values.rotation[0], values.rotation[1], values.rotation[2])
                            : entity.getLocalRotation();
                        const parentRotation = entity.parent?.getRotation() ?? Quat.IDENTITY;
                        look.setTRS(eye, new Quat().mul2(parentRotation, rotation), Vec3.ONE);
                    }
                    const at = corners.map((c) => look.transformPoint(c, new Vec3()));
                    const points = [
                        eye, at[0], eye, at[1], eye, at[2], eye, at[3],
                        at[0], at[1], at[1], at[2], at[2], at[3], at[3], at[0]
                    ];
                    keyFrustums.push({ animation: animationIndex, time: track.keyframes.times[k], points });
                    lines.push({ points, color: COLORS.key });
                });
            }
        });
        this.lines = lines;
        this.keyFrustums = keyFrustums;

        // the clipping planes keep every line and camera in view
        if (bounds) {
            const center = new Vec3(bounds.center[0], bounds.center[1], bounds.center[2]);
            let reach = 0;
            for (const { points } of lines) for (const p of points) reach = Math.max(reach, p.distance(center));
            for (const proxy of this.proxies) reach = Math.max(reach, proxy.getPosition().distance(center) * 1.2);
            if (reach !== this.reach) {
                this.reach = reach;
                setEditReach(this.viewer, reach);
            }
        }
        this.app.renderNextFrame = true;
    }

    private drawLines() {
        if (!this.editing) return;
        for (const { points, color } of this.lines) {
            if (points.length) this.app.drawLines(points, color, false, this.layer);
        }
        // each camera's line out to its focus, with a cross there, following its proxy as it moves
        if (!this.visitorView) {
            const selected = this.selection?.kind === 'camera' ? this.selection.index : -1;
            const size = this.frustumDepth() * 0.12;
            this.proxies.forEach((proxy, i) => {
                if (!this.cameraShown(i)) return;
                const eye = proxy.getPosition();
                const at = this.focusPoint(i);
                const color = i === selected ? COLORS.cameraSelected : COLORS.focus;
                this.app.drawLines(
                    [
                        eye, at,
                        new Vec3(at.x - size, at.y, at.z), new Vec3(at.x + size, at.y, at.z),
                        new Vec3(at.x, at.y - size, at.z), new Vec3(at.x, at.y + size, at.z),
                        new Vec3(at.x, at.y, at.z - size), new Vec3(at.x, at.y, at.z + size)
                    ],
                    color,
                    false,
                    this.layer
                );
            });
        }
        // the selected node's origin, along its axes, with no gizmo on it: a node holding nothing
        // shown (a look-at target, say) shows it is selected
        const selectedNode = this.selection?.kind === 'node' ? this.selectedEntity() : null;
        const gizmoed = [this.translate, this.rotate, this.scale].some((g) => g.nodes.length);
        if (selectedNode && !gizmoed && !this.visitorView) {
            const at = selectedNode.getPosition();
            // a camera's widget's size
            const size = this.frustumDepth();
            const points = [selectedNode.right, selectedNode.up, selectedNode.forward].flatMap((axis) => [
                axis.clone().mulScalar(-size).add(at),
                axis.clone().mulScalar(size).add(at)
            ]);
            this.app.drawLines(points, COLORS.nodeSelected, false, this.layer);
        }
        // the volumes' outlines and the sounds' spheres each frame, as their nodes move, are
        // animated or are placed
        for (const { points } of this.volumeOutlines()) this.app.drawLines(points, COLORS.volume, false, this.layer);
        for (const { points } of this.soundOutlines()) this.app.drawLines(points, COLORS.sound, false, this.layer);
    }
}

export type { AnnotationPlace, EditorTarget, Picked, PlaceTarget, Shown, Tool, ViewportEdit };
export { Editor, SHOW_ALL };
