// A camera is at its node's transform, looking down the node's -Z, its focus point `focus` ahead.
// Studio edits it as a pose: the node's position and the focus point, in the node's parent's
// space (as the node's transform and its tracks are), and the camera's fov.

import type { CameraPose, ExperienceSettingsV3, Transform } from '@playcanvas/supersplat-viewer/settings';
import { Mat4, Quat, Vec3 } from 'playcanvas';

import { toEuler } from './transform';

// enough digits that a round trip doesn't drift, few enough that float noise doesn't show
const tidy = (v: number) => {
    const r = Math.round(v * 1e5) / 1e5;
    return Object.is(r, -0) ? 0 : r;
};

/**
 * The point `focus` ahead of a node with this transform, along its -Z, in its parent's space.
 *
 * @param transform - The node's transform.
 * @param focus - The distance ahead, in the node's units.
 * @returns The point.
 */
const focusPoint = (transform: Transform | undefined, focus: number): [number, number, number] => {
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = transform ?? {};
    const ahead = new Quat()
        .setFromEulerAngles(rotation[0], rotation[1], rotation[2])
        .transformVector(new Vec3(0, 0, -focus * scale));
    return [position[0] + ahead.x, position[1] + ahead.y, position[2] + ahead.z];
};

/**
 * A camera's pose, in its node's parent's space: where its node is, its focus point and its fov.
 *
 * @param doc - The document.
 * @param index - The camera.
 * @param transform - The node's transform to take, if not its own (an animation's, say).
 * @returns The pose, or undefined for a camera that doesn't exist.
 */
const cameraPose = (doc: ExperienceSettingsV3, index: number, transform?: Transform): CameraPose | undefined => {
    const camera = doc.elements?.camera?.[index];
    if (!camera) return undefined;
    const t = transform ?? doc.nodes[camera.node]?.transform;
    const position = t?.position ?? [0, 0, 0];
    return { position: [...position], lookAt: focusPoint(t, camera.focus), fov: camera.fov };
};

/**
 * The node rotation, Euler degrees in the viewer's order, that turns its -Z from one point toward
 * another, +Y up, as the viewer turns a node toward its `lookAt`.
 *
 * @param from - The node's position.
 * @param to - The point it looks at.
 * @returns Euler degrees.
 */
const lookRotation = (from: readonly number[], to: readonly number[]): [number, number, number] => {
    const eye = new Vec3(from[0], from[1], from[2]);
    const target = new Vec3(to[0], to[1], to[2]);
    if (eye.equalsApprox(target, 1e-9)) return [0, 0, 0];
    const q = new Quat().setFromMat4(new Mat4().setLookAt(eye, target, Vec3.UP));
    return toEuler([q.x, q.y, q.z, q.w]);
};

/**
 * A document with a camera at a pose: its node moved and turned to it (its scale kept), its focus
 * the distance to the pose's look-at point, and its fov.
 *
 * @param doc - The document.
 * @param index - The camera.
 * @param pose - The pose, in its node's parent's space.
 * @returns The document.
 */
const withCameraPose = (doc: ExperienceSettingsV3, index: number, pose: CameraPose): ExperienceSettingsV3 => {
    const cameras = doc.elements?.camera;
    const camera = cameras?.[index];
    if (!cameras || !camera) return doc;
    const node = doc.nodes[camera.node];
    const scale = node?.transform?.scale ?? 1;
    const distance = Math.hypot(...pose.lookAt.map((v, i) => v - pose.position[i]));
    const nodes = doc.nodes.slice();
    nodes[camera.node] = {
        ...node,
        transform: {
            ...node?.transform,
            position: pose.position.map(tidy) as [number, number, number],
            rotation: lookRotation(pose.position, pose.lookAt)
        }
    };
    const next = cameras.slice();
    next[index] = { ...camera, fov: pose.fov, focus: tidy(distance / scale) || camera.focus };
    return { ...doc, nodes, elements: { ...doc.elements, camera: next } };
};

/**
 * The parent of a camera's node, whose space its pose is in; -1 for a top-level node.
 *
 * @param doc - The document.
 * @param index - The camera.
 * @returns The parent node, or -1.
 */
const poseSpace = (doc: ExperienceSettingsV3, index: number) => {
    const node = doc.elements?.camera?.[index]?.node;
    return node === undefined ? -1 : doc.nodes.findIndex((n) => n.children?.includes(node));
};

export { cameraPose, focusPoint, lookRotation, poseSpace, withCameraPose };
