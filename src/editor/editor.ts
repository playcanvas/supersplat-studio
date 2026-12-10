// The edit viewport's widgets, drawn by the viewer's own engine over the scene: a frustum for each
// camera, each animated camera's path, each splat's bounds, a ground grid, and move and rotate
// gizmos on the selection. Studio's editor camera places the view. A click selects what's under the
// pointer (a camera's frustum, else the node of the splat there), and a double-click focuses on it. None of it
// shows while the experience plays.

import {
    getEditorScene,
    getViewPose,
    pick,
    previewAnimation,
    sampleTrack,
    setEditView
} from '@playcanvas/supersplat-viewer/authoring';
import type { EditorScene } from '@playcanvas/supersplat-viewer/authoring';
import type { CameraPose, ExperienceSettingsV3, SceneBounds, Transform } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { BoundingBox, CameraGizmo, Color, Entity, Gizmo, Mat4, RotateGizmo, TranslateGizmo, Vec3 } from 'playcanvas';
import type { AppBase, EventHandle, Layer, TransformGizmo } from 'playcanvas';

import { EditorCamera } from './editor-camera';

/** What the editor can select and move: a node, or a camera element. */
type EditorTarget = { kind: 'node'; index: number } | { kind: 'camera'; index: number };

type Tool = 'translate' | 'rotate';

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
    | { kind: 'camera'; index: number; pose: CameraPose; previewed?: boolean };

type EditorCallbacks = {
    /** A click in the viewport chose this, or nothing. */
    select: (target: EditorTarget | null) => void;
    commit: (edit: ViewportEdit) => void;
};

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

const COLORS = {
    grid: new Color(1, 1, 1, 0.08),
    axisX: new Color(0.9, 0.3, 0.3, 0.5),
    axisZ: new Color(0.3, 0.5, 0.9, 0.5),
    bounds: new Color(1, 1, 1, 0.25),
    boundsSelected: new Color(1, 1, 1, 0.6),
    path: new Color(1, 0.75, 0.2, 0.55),
    pathSelected: new Color(1, 0.6, 0.1, 1),
    key: new Color(1, 1, 1, 0.9),
    camera: new Color(0.8, 0.85, 0.9, 1),
    start: new Color(0.35, 0.9, 0.55, 1)
};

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

class Editor {
    readonly camera: EditorCamera;

    private viewer: ViewerHandle;

    private scene: EditorScene;

    private app: AppBase;

    private callbacks: EditorCallbacks;

    private layer: Layer;

    private doc: ExperienceSettingsV3 | null = null;

    private selection: EditorTarget | null = null;

    // the poses cameras are shown at while an animation is previewed, by camera index, in their
    // node's space; their own poses otherwise
    private preview: ReadonlyMap<number, CameraPose> | null = null;

    // the transforms nodes are shown at while an animation that moves them is previewed, by index
    private previewNodes: ReadonlyMap<number, Required<Transform>> | null = null;

    private destroyed = false;

    private tool: Tool = 'translate';

    private editing = true;

    // one entity per document camera, carrying a camera component the gizmos draw
    private proxies: Entity[] = [];

    private proxyRoot: Entity;

    private frustums: CameraGizmo;

    private startFrustum: CameraGizmo;

    private translate: TranslateGizmo;

    private rotate: RotateGizmo;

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

        this.camera = new EditorCamera(this.canvas, () => {
            this.placeView();
        });
        this.camera.attach();
        this.canvas.addEventListener('dblclick', this.onDoubleClick);

        // one layer over the scene, keeping its depth, for the gizmos and lines
        this.layer = Gizmo.createLayer(app, 'Studio overlay', undefined, true);

        this.proxyRoot = new Entity('studio cameras');
        app.root.addChild(this.proxyRoot);

        this.frustums = new CameraGizmo(cameraComponent, this.layer);
        this.frustums.setTheme({ base: COLORS.camera });
        this.startFrustum = new CameraGizmo(cameraComponent, this.layer);
        this.startFrustum.setTheme({ base: COLORS.start });
        for (const gizmo of [this.frustums, this.startFrustum]) {
            gizmo.on('icon:select', (entity: Entity) => {
                this.widgetPress = { at: performance.now(), kind: 'icon' };
                const index = this.proxies.indexOf(entity);
                if (index >= 0) callbacks.select({ kind: 'camera', index });
            });
            gizmo.on('handle:start', () => {
                this.widgetPress = { at: performance.now(), kind: 'handle' };
                this.camera.release();
            });
            gizmo.on('handle:end', (entity: Entity, name: string) => this.commitCamera(entity, name));
        }

        this.translate = new TranslateGizmo(cameraComponent, this.layer);
        this.rotate = new RotateGizmo(cameraComponent, this.layer);
        for (const gizmo of [this.translate, this.rotate] as TransformGizmo[]) {
            gizmo.on('transform:start', () => {
                this.widgetPress = { at: performance.now(), kind: 'handle' };
                this.camera.release();
                this.dragging = true;
            });
            gizmo.on('transform:move', () => this.buildLines());
            gizmo.on('transform:end', () => {
                this.dragging = false;
                this.commitSelection();
            });
        }
        for (const gizmo of [this.frustums, this.startFrustum, this.translate, this.rotate] as Gizmo[]) {
            gizmo.on('render:update', () => {
                app.renderNextFrame = true;
            });
        }

        this.handles.push(
            app.on('update', (dt: number) => {
                this.frameOnLoad();
                this.followBounds();
                this.camera.update(dt);
            }),
            app.on('prerender', () => this.drawLines())
        );

        // after the gizmos' own listeners, so a press one of them takes shows as taken
        this.canvas.addEventListener('pointerdown', this.onPointerDown);
        this.canvas.addEventListener('pointerup', this.onPointerUp);
    }

    /** Takes the document, and redraws what depends on it. */
    setDocument(doc: ExperienceSettingsV3) {
        if (doc === this.doc || this.dragging) return;
        this.doc = doc;
        this.syncProxies();
        this.attachGizmo();
        this.buildLines();
        this.app.renderNextFrame = true;
    }

    /** Puts the gizmo on the selected node or camera, or on nothing. */
    setSelection(selection: EditorTarget | null) {
        const same = selection?.kind === this.selection?.kind && selection?.index === this.selection?.index;
        if (same) return;
        this.selection = selection;
        this.attachGizmo();
        this.buildLines();
    }

    setTool(tool: Tool) {
        this.tool = tool;
        this.attachGizmo();
    }

    /** Shows the widgets and takes the pointer, or hides them while the experience plays. */
    setEditing(editing: boolean) {
        if (editing === this.editing) return;
        this.editing = editing;
        this.layer.enabled = editing;
        this.proxyRoot.enabled = editing;
        if (editing) {
            this.camera.attach();
            // the view goes back to where editing left it
            this.placeView();
        } else {
            this.camera.detach();
        }
        this.attachGizmo();
        this.app.renderNextFrame = true;
    }

    /**
     * Previews an animation at a time: the viewer shows its values, and the cameras and nodes it
     * moves are shown at their poses and transforms then; null shows the document again. Moving a
     * camera or node shown so reports where it was moved to as previewed: it changes the
     * animation, not the camera or node. Does nothing once the editor is destroyed, as the viewer
     * goes with it.
     *
     * @param preview - The animation's index, the time on its clock, the poses of the cameras it
     * moves (by camera index, in their node's space), the transforms of the nodes it moves (by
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
     * @param pose - The pose to look through, in its node's space; the camera's own when not given.
     */
    lookThrough(index: number, pose?: CameraPose) {
        const camera = this.doc?.elements?.camera?.[index];
        if (!camera) return;
        const { position, lookAt, fov } = pose ?? camera;
        this.camera.look(this.scene.toWorld(camera.node, position), this.scene.toWorld(camera.node, lookAt), fov);
    }

    /**
     * The view's pose, in a node's space, as a camera on that node would take it.
     *
     * @param node - The node.
     * @returns The pose.
     */
    viewPose(node: number): CameraPose {
        return getViewPose(this.viewer, node);
    }

    /** Frames the selection, or the whole scene. */
    focus() {
        const bounds = this.viewer.sceneBounds;
        const radius = bounds ? Math.hypot(...bounds.halfExtents) : 1;
        const selected = this.selectedEntity();
        if (selected) {
            this.camera.frame(selected.getPosition(), radius * 0.25);
        } else if (bounds) {
            this.camera.frame(new Vec3(bounds.center[0], bounds.center[1], bounds.center[2]), radius);
        }
    }

    destroy() {
        this.destroyed = true;
        this.handles.forEach((h) => h.off());
        this.canvas.removeEventListener('dblclick', this.onDoubleClick);
        this.canvas.removeEventListener('pointerdown', this.onPointerDown);
        this.canvas.removeEventListener('pointerup', this.onPointerUp);
        this.camera.detach();
        for (const gizmo of [this.frustums, this.startFrustum, this.translate, this.rotate] as Gizmo[]) {
            gizmo.destroy();
        }
        this.proxyRoot.destroy();
        this.app.scene.layers.remove(this.layer);
    }

    // A click chooses a camera whose frustum it is on, else the node of the splat under the
    // pointer, else nothing
    private async click(e: MouseEvent) {
        const clicked = ++this.clicks;
        const camera = this.cameraAt(e);
        if (camera >= 0) {
            this.callbacks.select({ kind: 'camera', index: camera });
            return;
        }
        const point = await this.pickAt(e);
        if (clicked !== this.clicks || !this.editing) return;
        const splat = point ? this.splatAt(point) : -1;
        const node = splat >= 0 ? this.doc?.elements?.splat?.[splat]?.node : undefined;
        this.callbacks.select(node !== undefined ? { kind: 'node', index: node } : null);
    }

    // A double-click on a camera's icon or frustum frames it (the first click selected it); on a
    // gizmo's handle, nothing; elsewhere, the view glides to orbit the point of the splats under
    // the pointer, keeping its distance, or stays where it is if there are none there
    private async doubleClick(e: MouseEvent) {
        if (!this.editing || e.button !== 0) return;
        const press = this.widgetPress;
        if (press && performance.now() - press.at < WIDGET_PRESS_MS) {
            if (press.kind === 'icon') this.focus();
            return;
        }
        if (this.cameraAt(e) >= 0) {
            this.focus();
            return;
        }
        const point = await this.pickAt(e);
        if (point && this.editing) this.camera.focus(point);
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

    // The widgets follow the scene's bounds as splats load, go and move
    private followBounds() {
        const bounds = this.viewer.sceneBounds;
        if (!this.framed || bounds === this.bounds) return;
        this.bounds = bounds;
        if (bounds) this.camera.sceneRadius = Math.hypot(...bounds.halfExtents);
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
            transform.setTRS(proxy.getPosition(), proxy.getRotation(), Vec3.ONE);
            const screen = proxy.camera!.camera.getFrustumCorners().map((corner) => {
                const world = transform.transformPoint(corner, new Vec3());
                return view.worldToScreen(world, new Vec3());
            });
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

    // The view goes to the viewer, with the clipping planes reaching every widget
    private placeView() {
        const { camera } = this;
        setEditView(this.viewer, array(camera.position, 6), array(camera.target, 6), camera.fov, this.reach);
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
        this.camera.sceneRadius = radius;
        this.syncProxies();
        this.buildLines();
        const start = this.doc.start?.camera;
        if (start !== undefined && this.doc.elements?.camera?.[start]) {
            this.lookThrough(start);
        } else {
            const eye = new Vec3(2, 1, 2)
                .normalize()
                .mulScalar(radius / Math.sin((85 * Math.PI) / 360))
                .add(center);
            this.camera.look(eye, center, 85);
        }
    }

    // A proxy entity per document camera, at its pose in world space
    private syncProxies() {
        const cameras = this.doc?.elements?.camera ?? [];
        const radius = this.camera.sceneRadius;
        while (this.proxies.length < cameras.length) {
            const entity = new Entity(`camera ${this.proxies.length}`);
            entity.addComponent('camera', { enabled: false });
            this.proxyRoot.addChild(entity);
            this.proxies.push(entity);
        }
        for (const removed of this.proxies.splice(cameras.length)) removed.destroy();
        const horizontal = this.app.graphicsDevice.width > this.app.graphicsDevice.height;
        cameras.forEach((camera, i) => {
            const entity = this.proxies[i];
            const pose = this.preview?.get(i) ?? camera;
            const eye = this.scene.toWorld(camera.node, pose.position);
            const at = this.scene.toWorld(camera.node, pose.lookAt);
            entity.setPosition(eye);
            if (!eye.equalsApprox(at, 1e-6)) entity.lookAt(at);
            const component = entity.camera!;
            component.fov = pose.fov;
            component.horizontalFov = horizontal;
            component.nearClip = radius * 0.01;
            component.farClip = radius * 0.2;
        });
        const start = this.doc?.start?.camera;
        this.frustums.attach(this.proxies.filter((_, i) => i !== start));
        this.startFrustum.attach(start !== undefined && this.proxies[start] ? [this.proxies[start]] : []);
    }

    private selectedEntity(): Entity | null {
        const s = this.selection;
        if (!s || !this.doc) return null;
        if (s.kind === 'camera') return this.proxies[s.index] ?? null;
        return s.index < this.doc.nodes.length ? this.scene.nodeEntity(s.index) : null;
    }

    private attachGizmo() {
        const entity = this.editing ? this.selectedEntity() : null;
        const active = this.tool === 'translate' ? this.translate : this.rotate;
        const idle = this.tool === 'translate' ? this.rotate : this.translate;
        idle.detach();
        if (entity) active.attach([entity]);
        else active.detach();
        this.app.renderNextFrame = true;
    }

    // A move or turn in the viewport, written back as one edit
    private commitSelection() {
        const s = this.selection;
        const entity = this.selectedEntity();
        if (!s || !entity || !this.doc) return;
        if (s.kind === 'node') {
            const scale = entity.getLocalScale().x;
            this.callbacks.commit({
                kind: 'node',
                index: s.index,
                transform: {
                    position: array(entity.getLocalPosition()),
                    rotation: array(entity.getLocalEulerAngles(), 3),
                    scale: round(scale)
                },
                previewed: this.previewNodes?.has(s.index)
            });
        } else {
            this.commitCamera(entity, 'pose');
        }
    }

    // A camera proxy's pose, back in its node's space: the look-at point keeps its distance
    private commitCamera(entity: Entity, handle: string) {
        const index = this.proxies.indexOf(entity);
        const camera = this.doc?.elements?.camera?.[index];
        if (!camera) return;
        if (handle !== 'pose' && handle !== 'fov') {
            // near and far are the widget's own, not the document's
            this.syncProxies();
            return;
        }
        // a previewed camera moves from the pose it's shown at
        const shown = this.preview?.get(index);
        const from = shown ?? camera;
        const toLocal = new Mat4().copy(this.scene.nodeEntity(camera.node).getWorldTransform()).invert();
        const eye = entity.getPosition().clone();
        const distance = this.scene
            .toWorld(camera.node, from.lookAt)
            .distance(this.scene.toWorld(camera.node, from.position));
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
        // a box for each splat, brighter on the selected node's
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
            if (!box) return;
            const { center, halfExtents } = box;
            lines.push({
                points: boxLines([center.x, center.y, center.z], [halfExtents.x, halfExtents.y, halfExtents.z]),
                color: doc?.elements?.splat?.[index]?.node === selectedNode ? COLORS.boundsSelected : COLORS.bounds
            });
        });

        if (bounds) {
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

        // each camera track's position over its duration, with its keys marked
        const radius = this.camera.sceneRadius;
        const selectedCamera = this.selection?.kind === 'camera' ? this.selection.index : -1;
        for (const animation of doc?.animations ?? []) {
            for (const track of animation.tracks) {
                if (!('camera' in track.target) || !track.keyframes.values.position) continue;
                const cameraIndex = track.target.camera;
                const node = doc?.elements?.camera?.[cameraIndex]?.node;
                const times = Array.from({ length: PATH_SAMPLES + 1 }, (_, i) => (track.duration * i) / PATH_SAMPLES);
                const samples = sampleTrack(track, times).map((s) => this.scene.toWorld(node, s.position));
                const path: Vec3[] = [];
                for (let i = 1; i < samples.length; i++) path.push(samples[i - 1], samples[i]);
                lines.push({
                    points: path,
                    color: cameraIndex === selectedCamera ? COLORS.pathSelected : COLORS.path
                });
                // a small cross at each key
                const size = radius * 0.01;
                const keys: Vec3[] = [];
                const values = track.keyframes.values.position;
                track.keyframes.times.forEach((_, k) => {
                    const p = this.scene.toWorld(node, values.slice(k * 3, k * 3 + 3));
                    keys.push(
                        new Vec3(p.x - size, p.y, p.z),
                        new Vec3(p.x + size, p.y, p.z),
                        new Vec3(p.x, p.y - size, p.z),
                        new Vec3(p.x, p.y + size, p.z),
                        new Vec3(p.x, p.y, p.z - size),
                        new Vec3(p.x, p.y, p.z + size)
                    );
                });
                lines.push({ points: keys, color: COLORS.key });
            }
        }
        this.lines = lines;

        // the clipping planes keep every line and camera in view
        if (bounds) {
            const center = new Vec3(bounds.center[0], bounds.center[1], bounds.center[2]);
            let reach = 0;
            for (const { points } of lines) for (const p of points) reach = Math.max(reach, p.distance(center));
            for (const proxy of this.proxies) reach = Math.max(reach, proxy.getPosition().distance(center) * 1.2);
            if (reach !== this.reach) {
                this.reach = reach;
                if (this.editing) this.placeView();
            }
        }
        this.app.renderNextFrame = true;
    }

    private drawLines() {
        if (!this.editing) return;
        for (const { points, color } of this.lines) {
            if (points.length) this.app.drawLines(points, color, false, this.layer);
        }
    }
}

export type { EditorTarget, Tool, ViewportEdit };
export { Editor };
