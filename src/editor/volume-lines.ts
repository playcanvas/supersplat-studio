// A volume's outline as line segments, for the viewport: the shape the viewer tests the camera
// and clicks against, in its node's space, carried into world space.

import { Vec3 } from 'playcanvas';
import type { Mat4 } from 'playcanvas';

import type { VolumeSize } from '../scene/volume';

const SEGMENTS = 48;

/**
 * The outline of a volume's shape: a box's edges; three rings for a sphere; for a capsule,
 * cylinder or cone (along +Y) rings where it is widest and lines along its sides, with a
 * capsule's caps arched over in two planes.
 *
 * @param volume - The volume's shape and size.
 * @param transform - Its node's world transform.
 * @returns The segments' ends, in pairs, in world space.
 */
const volumeLines = (volume: VolumeSize, transform: Mat4): Vec3[] => {
    const local: [number, number, number][] = [];
    const segment = (a: [number, number, number], b: [number, number, number]) => local.push(a, b);
    // an arc about a centre in a plane spanned by two axes (0 x, 1 y, 2 z), between two angles
    const arc = (
        centre: [number, number, number],
        radius: number,
        u: number,
        v: number,
        from = 0,
        to = Math.PI * 2
    ) => {
        const steps = Math.max(2, Math.round((SEGMENTS * (to - from)) / (Math.PI * 2)));
        const at = (i: number): [number, number, number] => {
            const t = from + ((to - from) * i) / steps;
            const p: [number, number, number] = [...centre];
            p[u] += radius * Math.cos(t);
            p[v] += radius * Math.sin(t);
            return p;
        };
        for (let i = 0; i < steps; i++) segment(at(i), at(i + 1));
    };
    // lines up the side, at the four quarters
    const sides = (r: number, y0: number, y1: number, top = r) => {
        for (const [x, z] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1]
        ]) {
            segment([x * r, y0, z * r], [x * top, y1, z * top]);
        }
    };

    if (volume.shape === 'box') {
        const [hx, hy, hz] = volume.halfExtents;
        const corner = (i: number): [number, number, number] => [i & 1 ? hx : -hx, i & 2 ? hy : -hy, i & 4 ? hz : -hz];
        for (const [a, b] of [
            [0, 1],
            [2, 3],
            [4, 5],
            [6, 7],
            [0, 2],
            [1, 3],
            [4, 6],
            [5, 7],
            [0, 4],
            [1, 5],
            [2, 6],
            [3, 7]
        ]) {
            segment(corner(a), corner(b));
        }
    } else if (volume.shape === 'sphere') {
        arc([0, 0, 0], volume.radius, 0, 1);
        arc([0, 0, 0], volume.radius, 0, 2);
        arc([0, 0, 0], volume.radius, 1, 2);
    } else if (volume.shape === 'cylinder') {
        const h = volume.height / 2;
        arc([0, h, 0], volume.radius, 0, 2);
        arc([0, -h, 0], volume.radius, 0, 2);
        sides(volume.radius, -h, h);
    } else if (volume.shape === 'capsule') {
        const r = volume.radius;
        const h = Math.max(volume.height / 2 - r, 0);
        arc([0, h, 0], r, 0, 2);
        arc([0, -h, 0], r, 0, 2);
        sides(r, -h, h);
        // the caps, over the top and under the bottom, in the x-y and z-y planes
        for (const u of [0, 2]) {
            arc([0, h, 0], r, u, 1, 0, Math.PI);
            arc([0, -h, 0], r, u, 1, Math.PI, Math.PI * 2);
        }
    } else if (volume.shape === 'cone') {
        const h = volume.height / 2;
        arc([0, -h, 0], volume.radius, 0, 2);
        sides(volume.radius, -h, h, 0);
    }
    return local.map(([x, y, z]) => transform.transformPoint(new Vec3(x, y, z), new Vec3()));
};

export { volumeLines };
