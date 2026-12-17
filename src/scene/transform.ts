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
    for (let i = index; i >= 0; i = parent[i]) m.mul2(localMatrix(doc.nodes[i]?.transform), m);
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

export { carryPoint, localTransform, nearAngles, toEuler, worldMatrix };
