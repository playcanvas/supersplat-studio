import { math, Quat, Vec3 } from 'playcanvas';

const rotation = new Quat();
const forward = new Vec3();
const right = new Vec3();
const up = new Vec3();
const move = new Vec3();

// how long focusing takes to glide to its point
const GLIDE_SECONDS = 0.25;

// keys that fly the camera while the right button looks around
const FLY_KEYS: Record<string, [number, number, number]> = {
    KeyW: [0, 0, 1],
    KeyS: [0, 0, -1],
    KeyA: [-1, 0, 0],
    KeyD: [1, 0, 0],
    KeyE: [0, 1, 0],
    KeyQ: [0, -1, 0]
};

/**
 * Studio's own view of the scene while editing, apart from any camera in the document. It orbits
 * a target point: left drag orbits, right drag looks around from where the camera is (and W A S D,
 * Q E fly while it is held), middle or shift-left drag pans. Scrolling, as the SuperSplat editor
 * takes it: a wheel or a two-finger swipe dollies, as a pinch does; with Ctrl held it orbits, with
 * Shift it pans. Focusing glides to its point. It reports each change; the viewer is given the
 * view and draws it.
 */
class EditorCamera {
    /** The point orbited, world space. */
    readonly target = new Vec3();

    /** Degrees about the vertical. */
    yaw = 45;

    /** Degrees, negative looking down. */
    pitch = -25;

    distance = 5;

    fov = 60;

    /** The scene's size, which sets the speeds and the nearest the camera comes. */
    sceneRadius = 1;

    private canvas: HTMLCanvasElement;

    private onChange: () => void;

    // the drag in progress: which kind, and where the pointer was
    private drag: { mode: 'orbit' | 'look' | 'pan'; id: number; x: number; y: number } | null = null;

    private keys = new Set<string>();

    // whether Ctrl is held: a scroll with Ctrl set while it isn't is a trackpad's pinch
    private ctrlDown = false;

    // a focus under way: the target and distance it glides between, and how far along (0 to 1)
    private glide: { from: Vec3; to: Vec3; fromDistance: number; toDistance: number; t: number } | null = null;

    private listeners: [EventTarget, string, EventListener, AddEventListenerOptions?][] = [];

    constructor(canvas: HTMLCanvasElement, onChange: () => void) {
        this.canvas = canvas;
        this.onChange = onChange;
    }

    /** Whether the right button is looking around, when W A S D Q E fly. */
    get flying() {
        return this.drag?.mode === 'look';
    }

    /** The eye, world space. */
    get position() {
        return this.target.clone().sub(this.forward().mulScalar(this.distance));
    }

    /** Starts listening to the pointer, the wheel and the keyboard. */
    attach() {
        if (this.listeners.length) return;
        const on = (target: EventTarget, name: string, fn: EventListener, options?: AddEventListenerOptions) => {
            target.addEventListener(name, fn, options);
            this.listeners.push([target, name, fn, options]);
        };
        on(this.canvas, 'pointerdown', (e) => this.pointerDown(e as PointerEvent));
        on(this.canvas, 'pointermove', (e) => this.pointerMove(e as PointerEvent));
        on(this.canvas, 'pointerup', (e) => this.pointerUp(e as PointerEvent));
        on(this.canvas, 'pointercancel', (e) => this.pointerUp(e as PointerEvent));
        on(this.canvas, 'wheel', (e) => this.wheel(e as WheelEvent), { passive: false });
        on(this.canvas, 'contextmenu', (e) => e.preventDefault());
        on(window, 'keydown', (e) => {
            const { code } = e as KeyboardEvent;
            if (this.drag?.mode === 'look' && FLY_KEYS[code]) {
                this.keys.add(code);
                e.preventDefault();
            }
        });
        on(window, 'keyup', (e) => this.keys.delete((e as KeyboardEvent).code));
        on(window, 'blur', () => {
            this.keys.clear();
            this.ctrlDown = false;
        });
        // Ctrl as it's pressed and let go, wherever the focus is
        const ctrl = (down: boolean) => (e: Event) => {
            if ((e as KeyboardEvent).key === 'Control') this.ctrlDown = down;
        };
        on(window, 'keydown', ctrl(true), { capture: true });
        on(window, 'keyup', ctrl(false), { capture: true });
    }

    /** Stops listening, as when the experience plays. */
    detach() {
        for (const [target, name, fn, options] of this.listeners) target.removeEventListener(name, fn, options);
        this.listeners = [];
        this.drag = null;
        this.glide = null;
        this.keys.clear();
    }

    /**
     * Lets go of a drag that something else (a gizmo) has taken. The pointer stays captured: the
     * capture is the canvas's, which the gizmo took too, and keeps its drag's moves and its letting
     * go reaching it off the canvas.
     */
    release() {
        this.drag = null;
    }

    /**
     * Places the view.
     *
     * @param position - The eye.
     * @param target - The point to orbit.
     * @param fov - Degrees; kept when omitted.
     */
    look(position: Vec3, target: Vec3, fov = this.fov) {
        const dir = target.clone().sub(position);
        this.distance = Math.max(dir.length(), 1e-4);
        dir.mulScalar(1 / this.distance);
        this.pitch = Math.asin(math.clamp(dir.y, -1, 1)) * math.RAD_TO_DEG;
        this.yaw = Math.atan2(-dir.x, -dir.z) * math.RAD_TO_DEG;
        this.glide = null;
        this.target.copy(target);
        this.fov = fov;
        this.onChange();
    }

    /**
     * Frames a sphere, keeping the direction of view.
     *
     * @param center - Its center.
     * @param radius - Its radius.
     */
    frame(center: Vec3, radius: number) {
        this.focus(center, Math.max(radius, 1e-3) / Math.sin((this.fov * math.DEG_TO_RAD) / 2));
    }

    /**
     * Glides to orbit a point, keeping the direction of view.
     *
     * @param target - The point.
     * @param distance - How far the eye ends up from it; kept when omitted.
     */
    focus(target: Vec3, distance = this.distance) {
        this.glide = {
            from: this.target.clone(),
            to: target.clone(),
            fromDistance: this.distance,
            toDistance: distance,
            t: 0
        };
    }

    /**
     * Moves a focus along, and flies while the right button looks around.
     *
     * @param dt - Seconds since the last update.
     */
    update(dt: number) {
        const { glide } = this;
        if (glide) {
            glide.t = Math.min(1, glide.t + dt / GLIDE_SECONDS);
            const eased = 1 - (1 - glide.t) ** 3;
            this.target.lerp(glide.from, glide.to, eased);
            this.distance = glide.fromDistance + (glide.toDistance - glide.fromDistance) * eased;
            if (glide.t === 1) this.glide = null;
            this.onChange();
        }
        if (this.drag?.mode !== 'look' || this.keys.size === 0) return;
        move.set(0, 0, 0);
        for (const code of this.keys) {
            const [x, y, z] = FLY_KEYS[code];
            move.x += x;
            move.y += y;
            move.z += z;
        }
        this.axes();
        const speed = this.sceneRadius * 0.6 * dt;
        const delta = forward
            .clone()
            .mulScalar(move.z * speed)
            .add(right.clone().mulScalar(move.x * speed))
            .add(Vec3.UP.clone().mulScalar(move.y * speed));
        this.target.add(delta);
        this.onChange();
    }

    private forward() {
        rotation.setFromEulerAngles(this.pitch, this.yaw, 0);
        return rotation.transformVector(Vec3.FORWARD, new Vec3());
    }

    // the view's forward, right and up
    private axes() {
        rotation.setFromEulerAngles(this.pitch, this.yaw, 0);
        rotation.transformVector(Vec3.FORWARD, forward);
        rotation.transformVector(Vec3.RIGHT, right);
        rotation.transformVector(Vec3.UP, up);
    }

    private pointerDown(e: PointerEvent) {
        // a gizmo listening first has taken the press
        if (this.drag || e.defaultPrevented) return;
        const mode = e.button === 2 ? 'look' : e.button === 1 || e.shiftKey ? 'pan' : e.button === 0 ? 'orbit' : null;
        if (!mode) return;
        this.glide = null;
        this.drag = { mode, id: e.pointerId, x: e.clientX, y: e.clientY };
        this.canvas.setPointerCapture(e.pointerId);
    }

    private pointerMove(e: PointerEvent) {
        const { drag } = this;
        if (!drag || e.pointerId !== drag.id) return;
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        drag.x = e.clientX;
        drag.y = e.clientY;
        if (drag.mode === 'orbit') {
            this.yaw -= dx * 0.3;
            this.pitch = math.clamp(this.pitch - dy * 0.3, -89, 89);
        } else if (drag.mode === 'look') {
            // turn about the eye: the target swings round it
            const eye = this.position;
            this.yaw -= dx * 0.2;
            this.pitch = math.clamp(this.pitch - dy * 0.2, -89, 89);
            this.target.copy(eye).add(this.forward().mulScalar(this.distance));
        } else {
            this.pan(dx, dy);
        }
        this.onChange();
    }

    // Moves the target across the view by pixels, so the scene follows the pointer
    private pan(dx: number, dy: number) {
        this.axes();
        const scale = (2 * this.distance * Math.tan((this.fov * math.DEG_TO_RAD) / 2)) / this.canvas.clientHeight;
        this.target.add(right.mulScalar(-dx * scale)).add(up.mulScalar(dy * scale));
    }

    private pointerUp(e: PointerEvent) {
        if (!this.drag || e.pointerId !== this.drag.id) return;
        if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
        this.drag = null;
        this.keys.clear();
    }

    // A scroll, as the SuperSplat editor takes it: a mouse wheel and a trackpad's swipe can't be told
    // apart, so modifiers choose. Ctrl held orbits and Shift pans, by both of a swipe's directions, as
    // a drag does; anything else dollies, a pinch (macOS sends Ctrl with it) ten times as fast, its
    // steps being small
    private wheel(e: WheelEvent) {
        e.preventDefault();
        this.glide = null;
        const { deltaX, deltaY } = e;
        const pinch = (e.ctrlKey && !this.ctrlDown) || e.metaKey;
        if (e.ctrlKey && !pinch) {
            this.yaw -= deltaX * 0.3;
            this.pitch = math.clamp(this.pitch - deltaY * 0.3, -89, 89);
        } else if (e.shiftKey) {
            this.pan(deltaX, deltaY);
        } else {
            // near enough for a small thing in a large scene, which framing it comes closer than 1%
            const min = this.sceneRadius * 1e-4;
            this.distance = Math.max(min, this.distance * Math.exp(deltaY * (pinch ? 0.01 : 0.001)));
        }
        this.onChange();
    }
}

export { EditorCamera };
