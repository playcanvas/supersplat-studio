import type { CameraPose } from '@playcanvas/supersplat-viewer/settings';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { EditorTarget } from '../editor/editor';
import {
    DEFAULT_FRAME_RATE,
    frameRate,
    keyFade,
    keyPose,
    keyRoll,
    keySound,
    keyTransform,
    keyVisible,
    unkey,
    valueKeyState
} from '../scene/anim-ops';
import type { KeyEdit } from '../scene/anim-ops';
import {
    cameraFade,
    cameraPoses,
    nodeRoll,
    nodeTransforms,
    soundValue,
    splatVisible,
    timelineIndex
} from '../scene/animation';
import type { NodeTransform } from '../scene/animation';
import type { Scene } from '../scene/ops';
import { nearAngles } from '../scene/transform';
import { createTimeSignal } from '../ui-kit';
import type { KeyState } from '../ui-kit';

/**
 * A camera or node moved while previewed and not keyed: shown until keyed, reverted or scrubbed
 * away.
 */
type Pending =
    | { animation: number; kind: 'camera'; index: number; pose: CameraPose }
    | { animation: number; kind: 'node'; index: number; transform: NodeTransform };

type KeyingOptions = {
    scene: Scene | null;
    /** Whether the timeline is open, previewing its animation. */
    open: boolean;
    /** The timeline's animation, by id. */
    animation: string | null;
    /** A structural edit, or the reason it was refused. */
    apply: (result: Scene | string) => void;
    /** A change finishing the last step, as a slider's drag goes on. */
    amend: (scene: Scene) => void;
};

// Edits to one camera's fade, or one sound's value, at one time this close together are one undo
// step: a slider drag
const FADE_COALESCE_MS = 800;

const targetOf = ({ kind, index }: EditorTarget) => (kind === 'camera' ? { camera: index } : { node: index });

/**
 * Keying while the timeline previews an animation, shared by the timeline, the inspector and the
 * viewport: the playhead, a change not keyed yet, and auto-key. A previewed camera or node moved
 * (in the viewport or the inspector) is keyed at once with auto-key on; otherwise the change is
 * pending, shown as changed until it's keyed or reverted, and a scrub or another animation drops
 * it.
 *
 * @param options - The scene, whether the timeline is open, its animation, and where edits go.
 * @returns The keying state and what it does.
 */
const useKeying = ({ scene, open, animation: animationId, apply, amend }: KeyingOptions) => {
    const time = useMemo(() => createTimeSignal(0), []);
    const [pending, setPending] = useState<Pending | null>(null);
    // the last fade or sound value keyed, for coalescing a drag; any other edit in between starts a new step
    const lastFade = useRef<{ scene: Scene; what: string; time: number; at: number } | null>(null);
    const [autoKey, setAutoKey] = useState(false);
    const index = scene ? timelineIndex(scene, animationId) : -1;
    const animation = open && index >= 0 ? scene?.doc.animations?.[index] : undefined;

    // a scrub drops a change not keyed, as does closing the timeline or showing another animation
    useEffect(() => time.subscribe(() => setPending(null)), [time]);
    if (pending && (!animation || pending.animation !== index)) setPending(null);
    const current = pending && animation && pending.animation === index ? pending : null;

    const at = () => {
        const fps = animation ? frameRate(animation) : DEFAULT_FRAME_RATE;
        return Math.round(time.get() * fps) / fps;
    };
    // A key set at the playhead; one on the same value at the same time just before is the same step
    const coalesce = (what: string, key: (t: number) => KeyEdit | string) => {
        const t = at();
        const result = key(t);
        if (typeof result === 'string') {
            apply(result);
            return;
        }
        const now = performance.now();
        const last = lastFade.current;
        const same = last && last.scene === scene && last.what === what && last.time === t;
        if (same && now - last.at < FADE_COALESCE_MS) amend(result.scene);
        else apply(result.scene);
        lastFade.current = { scene: result.scene, what, time: t, at: now };
    };
    const commit = (result: KeyEdit | Scene | string) => {
        apply(typeof result === 'string' || !('selection' in result) ? result : result.scene);
        // what the user should know about where the keys went
        if (typeof result !== 'string' && 'message' in result && result.message) apply(result.message);
        setPending(null);
    };

    return {
        time,
        /** The previewed animation, while the timeline is open. */
        animation,
        index,
        pending: current,
        autoKey,
        setAutoKey,
        /**
         * The pose a camera is shown at: its change not keyed, or the animation's at a time.
         *
         * @param camera - The camera's index.
         * @param t - Seconds.
         * @returns The pose, or undefined where the animation doesn't move it.
         */
        shownPose: (camera: number, t: number): CameraPose | undefined => {
            if (!scene || !animation) return undefined;
            if (current?.kind === 'camera' && current.index === camera) return current.pose;
            return cameraPoses(scene.doc, animation, t).get(camera);
        },
        /**
         * The transform a node is shown at: its change not keyed, or the animation's at a time.
         *
         * @param node - The node's index.
         * @param t - Seconds.
         * @returns The transform, or undefined where the animation doesn't move it.
         */
        /**
         * A camera's fade at a time (0 clear, 1 black).
         *
         * @param camera - The camera's index.
         * @param t - Seconds.
         * @returns The animation's fade, or the camera's own where the animation doesn't fade it.
         */
        shownFade: (camera: number, t: number) =>
            (animation ? cameraFade(animation, camera, t) : undefined) ??
            scene?.doc.elements?.camera?.[camera]?.fade ??
            0,
        /**
         * Whether a splat shows at a time.
         *
         * @param splat - The splat's index.
         * @param t - Seconds.
         * @returns The animation's, or the splat's own where the animation doesn't key it.
         */
        shownVisible: (splat: number, t: number) =>
            (animation ? splatVisible(animation, splat, t) : undefined) ??
            scene?.doc.elements?.splat?.[splat]?.visible !== false,
        /**
         * How a splat's visibility is keyed at a time.
         *
         * @param splat - The splat's index.
         * @param t - Seconds.
         * @returns Its key state.
         */
        visibleState: (splat: number, t: number): KeyState =>
            animation ? valueKeyState(animation, { splat }, 'visible', t) : 'none',
        /**
         * Keys whether a splat shows at the playhead.
         *
         * @param splat - The splat's index.
         * @param visible - Whether it shows from then.
         */
        keyVisible: (splat: number, visible: boolean) => {
            if (scene && animation) commit(keyVisible(scene, index, splat, at(), visible));
        },
        /**
         * Removes a splat's visible key at the playhead.
         *
         * @param splat - The splat's index.
         */
        unkeyVisible: (splat: number) => {
            if (scene && animation) commit(unkey(scene, index, { splat }, at()));
        },
        /**
         * A transform the gizmo made, its rotation unwrapped toward the one shown at the playhead,
         * so a turn past 180° keys as far as it went.
         *
         * @param node - The node's index.
         * @param transform - Its transform, as the entity reports it.
         * @returns The transform.
         */
        turnedFromShown: (node: number, transform: NodeTransform): NodeTransform => {
            const shown =
                current?.kind === 'node' && current.index === node
                    ? current.transform
                    : scene && animation
                      ? nodeTransforms(scene.doc, animation, at()).get(node)
                      : undefined;
            const near = shown?.rotation ?? scene?.doc.nodes[node]?.transform?.rotation ?? [0, 0, 0];
            return { ...transform, rotation: nearAngles(transform.rotation, near) };
        },
        shownTransform: (node: number, t: number): NodeTransform | undefined => {
            if (!scene || !animation) return undefined;
            if (current?.kind === 'node' && current.index === node) return current.transform;
            return nodeTransforms(scene.doc, animation, t).get(node);
        },
        /**
         * How a camera's or node's value is keyed at a time, or changed and not keyed.
         *
         * @param target - The camera or node.
         * @param name - The value.
         * @param t - Seconds.
         * @returns Its key state.
         */
        keyState: (target: EditorTarget, name: string, t: number): KeyState => {
            if (!animation) return 'none';
            // a change not keyed is a pose or transform; a fade is keyed as it changes
            if (name !== 'fade' && current?.kind === target.kind && current.index === target.index) return 'changed';
            return valueKeyState(animation, targetOf(target), name, t);
        },
        /**
         * A previewed camera moved: keyed with auto-key, otherwise pending.
         *
         * @param camera - The camera's index.
         * @param pose - Its new pose, in its node's parent's space.
         */
        editPose: (camera: number, pose: CameraPose) => {
            if (!scene || !animation) return;
            if (autoKey) commit(keyPose(scene, index, camera, at(), pose));
            else setPending({ animation: index, kind: 'camera', index: camera, pose });
        },
        /**
         * A previewed node moved: keyed with auto-key, otherwise pending.
         *
         * @param node - The node's index.
         * @param transform - Its new transform, in its parent's space.
         */
        editTransform: (node: number, transform: NodeTransform) => {
            if (!scene || !animation) return;
            if (autoKey) commit(keyTransform(scene, index, node, at(), transform));
            else setPending({ animation: index, kind: 'node', index: node, transform });
        },
        /**
         * Keys a camera's pose at the playhead.
         *
         * @param camera - The camera's index.
         * @param pose - The pose to key.
         */
        keyCamera: (camera: number, pose: CameraPose) => {
            if (scene && animation) commit(keyPose(scene, index, camera, at(), pose));
        },
        /**
         * Keys a node's transform at the playhead.
         *
         * @param node - The node's index.
         * @param transform - The transform to key.
         */
        keyNode: (node: number, transform: NodeTransform) => {
            if (scene && animation) commit(keyTransform(scene, index, node, at(), transform));
        },
        /**
         * Keys a camera's fade at the playhead. Changes to it at one time in quick succession, as
         * a slider drags, are one undo step.
         *
         * @param camera - The camera's index.
         * @param fade - The fade, 0 clear to 1 black.
         */
        keyFade: (camera: number, fade: number) => {
            if (scene && animation) coalesce(`camera ${camera}`, (t) => keyFade(scene, index, camera, t, fade));
        },
        /**
         * The roll of a node looking at another at a time.
         *
         * @param node - The node's index.
         * @param t - Seconds.
         * @returns Degrees: the animation's, or the node's own where the animation doesn't key it.
         */
        shownRoll: (node: number, t: number) =>
            (animation ? nodeRoll(animation, node, t) : undefined) ?? scene?.doc.nodes[node]?.lookAt?.roll ?? 0,
        /**
         * Keys the roll of a node looking at another at the playhead. Changes to it at one time in
         * quick succession, as a slider drags, are one undo step.
         *
         * @param node - The node's index.
         * @param roll - Degrees.
         */
        keyRoll: (node: number, roll: number) => {
            if (scene && animation) coalesce(`roll ${node}`, (t) => keyRoll(scene, index, node, t, roll));
        },
        /**
         * Removes a node's roll key at the playhead.
         *
         * @param node - The node's index.
         */
        unkeyRoll: (node: number) => {
            if (scene && animation) commit(unkey(scene, index, { node, name: 'roll' }, at()));
        },
        /**
         * A sound's gain or pitch at a time.
         *
         * @param sound - The sound's index.
         * @param name - `gain` or `pitch`.
         * @param t - Seconds.
         * @returns The animation's, or the sound's own where the animation doesn't key it.
         */
        shownSound: (sound: number, name: 'gain' | 'pitch', t: number) => {
            const own = scene?.doc.elements?.sound?.[sound];
            return (
                (animation ? soundValue(animation, sound, name, t) : undefined) ??
                (name === 'gain' ? (own?.gain ?? 1) : (own?.pitch ?? 1))
            );
        },
        /**
         * How a sound's gain or pitch is keyed at a time.
         *
         * @param sound - The sound's index.
         * @param name - `gain` or `pitch`.
         * @param t - Seconds.
         * @returns Its key state.
         */
        soundState: (sound: number, name: 'gain' | 'pitch', t: number): KeyState =>
            animation ? valueKeyState(animation, { sound }, name, t) : 'none',
        /**
         * Keys a sound's gain or pitch at the playhead. Changes to it at one time in quick
         * succession, as a slider drags, are one undo step.
         *
         * @param sound - The sound's index.
         * @param name - `gain` or `pitch`.
         * @param value - The value.
         */
        keySound: (sound: number, name: 'gain' | 'pitch', value: number) => {
            if (scene && animation) coalesce(`sound ${sound} ${name}`, (t) => keySound(scene, index, sound, name, t, value));
        },
        /**
         * Removes a sound's gain or pitch key at the playhead.
         *
         * @param sound - The sound's index.
         * @param name - `gain` or `pitch`.
         */
        unkeySound: (sound: number, name: 'gain' | 'pitch') => {
            if (scene && animation) commit(unkey(scene, index, { sound, name }, at()));
        },
        /**
         * Removes a camera's or node's keys at the playhead: a camera's pose keys, or its fade keys.
         *
         * @param target - The camera or node.
         * @param fade - Whether it's the camera's fade keys.
         */
        unkeyAt: (target: EditorTarget, fade = false) => {
            if (scene && animation) commit(unkey(scene, index, targetOf(target), at(), fade));
        },
        /** Drops the change not keyed. */
        revert: () => setPending(null)
    };
};

type Keying = ReturnType<typeof useKeying>;

export type { Keying, Pending };
export { useKeying };
