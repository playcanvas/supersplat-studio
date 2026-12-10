import type { CameraPose } from '@playcanvas/supersplat-viewer/settings';
import { useEffect, useMemo, useState } from 'react';

import type { EditorTarget } from '../editor/editor';
import { DEFAULT_FRAME_RATE, frameRate, keyPose, keyTransform, unkey, valueKeyState } from '../scene/anim-ops';
import type { KeyEdit } from '../scene/anim-ops';
import { cameraPoses, nodeTransforms, timelineIndex } from '../scene/animation';
import type { NodeTransform } from '../scene/animation';
import type { Scene } from '../scene/ops';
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
};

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
const useKeying = ({ scene, open, animation: animationId, apply }: KeyingOptions) => {
    const time = useMemo(() => createTimeSignal(0), []);
    const [pending, setPending] = useState<Pending | null>(null);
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
    const commit = (result: KeyEdit | Scene | string) => {
        apply(typeof result === 'string' || !('selection' in result) ? result : result.scene);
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
            if (current?.kind === target.kind && current.index === target.index) return 'changed';
            return valueKeyState(animation, targetOf(target), name, t);
        },
        /**
         * A previewed camera moved: keyed with auto-key, otherwise pending.
         *
         * @param camera - The camera's index.
         * @param pose - Its new pose, in its node's space.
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
         * Removes a camera's or node's keys at the playhead.
         *
         * @param target - The camera or node.
         */
        unkeyAt: (target: EditorTarget) => {
            if (scene && animation) commit(unkey(scene, index, targetOf(target), at()));
        },
        /** Drops the change not keyed. */
        revert: () => setPending(null)
    };
};

type Keying = ReturnType<typeof useKeying>;

export type { Keying, Pending };
export { useKeying };
