// A camera is at its node's transform, looking down the node's -Z, its focus point `focus` ahead,
// or the node its node looks at. Studio edits it as a pose: the node's position and the focus
// point, in the node's parent's space (as the node's transform and its tracks are, and the node
// looked at, a sibling), and the camera's fov.

import type { CameraPose, ExperienceSettingsV3, Transform } from '@playcanvas/supersplat-viewer/settings';
import { Quat, Vec3 } from 'playcanvas';

import { carryBetween, lookRotation } from './transform';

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
 * A camera's pose, in its node's parent's space: where its node is, its focus point (the node its
 * node looks at, else `focus` ahead) and its fov.
 *
 * @param doc - The document.
 * @param index - The camera.
 * @param transforms - Nodes' transforms to take, by node, where not their own (an animation's, say).
 * @returns The pose, or undefined for a camera that doesn't exist.
 */
const cameraPose = (
    doc: ExperienceSettingsV3,
    index: number,
    transforms?: ReadonlyMap<number, Transform>
): CameraPose | undefined => {
    const camera = doc.elements?.camera?.[index];
    if (!camera) return undefined;
    const transform = (node: number) => transforms?.get(node) ?? doc.nodes[node]?.transform;
    const t = transform(camera.node);
    const position = t?.position ?? [0, 0, 0];
    const looked = doc.nodes[camera.node]?.lookAt?.node;
    const lookAt =
        looked === undefined
            ? focusPoint(t, camera.focus ?? 1)
            : carryBetween(doc, transform(looked)?.position ?? [0, 0, 0], looked, camera.node);
    return { position: [...position], lookAt, fov: camera.fov };
};

/**
 * A document with a camera at a pose: its node moved, and turned to the pose's look-at point (its
 * scale kept), its focus the distance to it; a camera looking at a node only moves, and turns to
 * that node. And its fov.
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
    const nodes = doc.nodes.slice();
    const next = cameras.slice();
    next[index] = { ...camera, fov: pose.fov };
    if (node?.lookAt) {
        nodes[camera.node] = {
            ...node,
            transform: { ...node.transform, position: pose.position.map(tidy) as [number, number, number] }
        };
        return { ...doc, nodes, elements: { ...doc.elements, camera: next } };
    }
    const scale = node?.transform?.scale ?? 1;
    const distance = Math.hypot(...pose.lookAt.map((v, i) => v - pose.position[i]));
    nodes[camera.node] = {
        ...node,
        transform: {
            ...node?.transform,
            position: pose.position.map(tidy) as [number, number, number],
            rotation: lookRotation(pose.position, pose.lookAt)
        }
    };
    next[index] = { ...next[index], focus: tidy(distance / scale) || camera.focus };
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
