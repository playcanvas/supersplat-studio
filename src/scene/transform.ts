// Node transforms as the viewer applies them (position, engine-order Euler degrees, uniform
// scale on each node's entity), for edits that keep something where it is in the world while it
// moves to another node.

import type { ExperienceSettingsV3, Transform } from '@playcanvas/supersplat-viewer/settings';
import { Mat4, Quat, Vec3 } from 'playcanvas';

// The matrix a node's own transform makes, as the viewer's entity has it
const localMatrix = (transform: Transform | undefined) => {
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = transform ?? {};
    return new Mat4().setTRS(
        new Vec3(position[0], position[1], position[2]),
        new Quat().setFromEulerAngles(rotation[0], rotation[1], rotation[2]),
        new Vec3(scale, scale, scale)
    );
};

// each node's parent, -1 at the top level
const parentsOf = (doc: ExperienceSettingsV3) => {
    const parent = new Array<number>(doc.nodes.length).fill(-1);
    doc.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parent[c] = i)));
    return parent;
};

/**
 * A point in the space one node is placed in (its parent's) carried into another's, as the nodes
 * rest; the same point for two nodes with one parent.
 *
 * @param doc - The document.
 * @param point - The point, in the space `from` is placed in.
 * @param from - The node.
 * @param to - The other node.
 * @returns The point, in the space `to` is placed in.
 */
const carryBetween = (
    doc: ExperienceSettingsV3,
    point: readonly number[],
    from: number,
    to: number
): [number, number, number] => {
    const parent = parentsOf(doc);
    if (parent[from] === parent[to]) return [point[0], point[1], point[2]];
    return carryPoint(point, worldMatrix(doc, parent[from], parent), worldMatrix(doc, parent[to], parent));
};

/**
 * A node's transform as it rests: one looking at another turned to it, then by its roll.
 *
 * @param doc - The document.
 * @param index - The node.
 * @returns The transform.
 */
const restTransform = (doc: ExperienceSettingsV3, index: number): Transform | undefined => {
    const node = doc.nodes[index];
    const looked = node?.lookAt?.node;
    if (looked === undefined) return node?.transform;
    const from = node.transform?.position ?? [0, 0, 0];
    const to = carryBetween(doc, doc.nodes[looked]?.transform?.position ?? [0, 0, 0], looked, index);
    return { ...node.transform, rotation: lookRotation(from, to, node.lookAt?.roll ?? 0) };
};

/**
 * The node rotation, Euler degrees in the viewer's order, that turns its -Z from one point toward
 * another, +Y up, then by a roll about its own Z, as the viewer turns a node toward the node it
 * looks at.
 *
 * @param from - The node's position.
 * @param to - The point it looks at.
 * @param roll - Degrees about its Z, after.
 * @returns Euler degrees.
 */
const lookRotation = (from: readonly number[], to: readonly number[], roll = 0): [number, number, number] => {
    const eye = new Vec3(from[0], from[1], from[2]);
    const target = new Vec3(to[0], to[1], to[2]);
    const q = eye.equalsApprox(target, 1e-9)
        ? new Quat()
        : new Quat().setFromMat4(new Mat4().setLookAt(eye, target, Vec3.UP));
    if (roll !== 0) q.mul(new Quat().setFromEulerAngles(0, 0, roll));
    return toEuler([q.x, q.y, q.z, q.w]);
};

/**
 * A node's world matrix: its transform through its parents'. Identity for -1, the top level.
 *
 * @param doc - The document.
 * @param index - The node, or -1.
 * @param parent - Each node's parent, -1 for a top-level one.
 * @returns The matrix.
 */
const worldMatrix = (doc: ExperienceSettingsV3, index: number, parent: number[]): Mat4 => {
    const m = new Mat4();
    for (let i = index; i >= 0; i = parent[i]) m.mul2(localMatrix(restTransform(doc, i)), m);
    return m;
};

// enough digits that a round trip doesn't drift, few enough that float noise doesn't show
const tidy = (v: number) => {
    const r = Math.round(v * 1e5) / 1e5;
    return Object.is(r, -0) ? 0 : r;
};

/**
 * The local transform that puts something at `world` under a parent at `parentWorld`. Every scale
 * in v3 is uniform, so the result is exact.
 *
 * @param world - Where it is in the world.
 * @param parentWorld - The new parent's world matrix.
 * @returns The transform, in the document's terms.
 */
const localTransform = (world: Mat4, parentWorld: Mat4): Required<Transform> => {
    const local = parentWorld.clone().invert().mul(world);
    const position = local.getTranslation();
    const scale = local.getScale().x;
    const euler = new Quat().setFromMat4(local).getEulerAngles();
    return {
        position: [tidy(position.x), tidy(position.y), tidy(position.z)],
        rotation: [tidy(euler.x), tidy(euler.y), tidy(euler.z)],
        scale: tidy(scale)
    };
};

/**
 * A point in one node's space carried into another's, so it stays where it is in the world.
 *
 * @param point - The point.
 * @param from - Its node's world matrix.
 * @param to - The other node's world matrix.
 * @returns The point in the other node's space.
 */
const carryPoint = (point: readonly number[], from: Mat4, to: Mat4): [number, number, number] => {
    const p = to
        .clone()
        .invert()
        .mul(from)
        .transformPoint(new Vec3(point[0], point[1], point[2]));
    return [tidy(p.x), tidy(p.y), tidy(p.z)];
};

/**
 * Euler degrees the engine gave back wrapped, each angle moved by whole turns to within 180° of
 * the rotation they came from, so turns the gizmo makes add up, past 180° and round again.
 *
 * @param angles - Euler degrees, as an entity reports them.
 * @param near - The rotation before, Euler degrees.
 * @returns The angles, unwrapped.
 */
const nearAngles = (angles: readonly number[], near: readonly number[]): [number, number, number] =>
    angles.map((a, i) => tidy(a + Math.round((near[i] - a) / 360) * 360)) as [number, number, number];

/**
 * A quaternion (x, y, z, w) as a node's rotation, Euler degrees in the viewer's order.
 *
 * @param q - The quaternion.
 * @returns Euler degrees.
 */
const toEuler = (q: readonly number[]): [number, number, number] => {
    const euler = new Quat(q[0], q[1], q[2], q[3]).normalize().getEulerAngles();
    return [tidy(euler.x), tidy(euler.y), tidy(euler.z)];
};

export { carryBetween, carryPoint, localTransform, lookRotation, nearAngles, restTransform, toEuler, worldMatrix };
