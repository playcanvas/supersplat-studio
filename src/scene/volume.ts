// A volume shape's kind and size: the shapes the viewer and the engine's gizmos share, switching
// between them keeping the size as the SuperSplat editor does, and scaling one.

import type { VolumeShape } from '@playcanvas/supersplat-viewer/settings';

/** A shape's kind: box, sphere, capsule, cylinder or cone. */
type ShapeType = VolumeShape['shape'];

/** A volume shape without the node that places it: its kind and size. */
type VolumeSize =
    | { shape: 'box'; halfExtents: [number, number, number] }
    | { shape: 'sphere'; radius: number }
    | { shape: 'capsule' | 'cylinder' | 'cone'; radius: number; height: number };

/** The shapes, in the order menus list them, with their icons. */
const VOLUME_SHAPES: { value: ShapeType; label: string; icon: string }[] = [
    { value: 'box', label: 'Box', icon: 'node-box' },
    { value: 'sphere', label: 'Sphere', icon: 'node-sphere' },
    { value: 'capsule', label: 'Capsule', icon: 'node-capsule' },
    { value: 'cylinder', label: 'Cylinder', icon: 'node-cylinder' },
    { value: 'cone', label: 'Cone', icon: 'node-cone' }
];

const round = (value: number) => Math.round(value * 1e4) / 1e4;

// The size as the editor holds it: a radius (or half width), a half height and a half depth
const extents = (volume: VolumeSize): [number, number, number] => {
    if (volume.shape === 'box') return [...volume.halfExtents];
    if (volume.shape === 'sphere') return [volume.radius, volume.radius, volume.radius];
    return [volume.radius, volume.height / 2, volume.radius];
};

// A shape with that size
const fromExtents = (shape: ShapeType, [x, y, z]: [number, number, number]): VolumeSize => {
    if (shape === 'box') return { shape, halfExtents: [round(x), round(y), round(z)] };
    if (shape === 'sphere') return { shape, radius: round(x) };
    return { shape, radius: round(x), height: round(y * 2) };
};

/**
 * A volume's size in another shape, as the editor's `convertSize`: round shapes keep their radius
 * and height, a box becomes the cylinder around it (its larger half width the radius) and back,
 * and a sphere takes the radius, becoming a capsule or cylinder twice as tall as wide.
 *
 * @param volume - The volume, or its size.
 * @param shape - The shape it becomes.
 * @returns Its size in that shape.
 */
const convertSize = (volume: VolumeSize, shape: ShapeType): VolumeSize => {
    const [x, y, z] = extents(volume);
    const r = volume.shape === 'box' ? Math.max(x, z) : x;
    if (shape === 'sphere') return fromExtents(shape, [r, r, r]);
    if (volume.shape === 'sphere') {
        const tall = shape === 'capsule' || shape === 'cylinder';
        return fromExtents(shape, [r, tall ? r * 2 : r, r]);
    }
    if (shape === 'box') return fromExtents(shape, [x, y, volume.shape === 'box' ? z : x]);
    return fromExtents(shape, [r, y, r]);
};

// The volume with its size fields swapped for another's
const withSize = <T extends VolumeSize>(volume: T, size: VolumeSize): T => {
    const {
        halfExtents: _h,
        radius: _r,
        height: _y,
        ...rest
    } = volume as T & {
        halfExtents?: unknown;
        radius?: unknown;
        height?: unknown;
    };
    return { ...rest, ...size } as T;
};

/**
 * A volume in another shape, its size converted (see {@link convertSize}); its node, name, falloff
 * and events stay.
 *
 * @param volume - The volume.
 * @param shape - The shape it becomes.
 * @returns The volume.
 */
const changeShape = <T extends VolumeSize>(volume: T, shape: ShapeType): T =>
    volume.shape === shape ? volume : withSize(volume, convertSize(volume, shape));

/**
 * A volume grown or shrunk about its centre.
 *
 * @param volume - The volume.
 * @param factor - How much bigger.
 * @returns The volume.
 */
const scaleVolume = <T extends VolumeSize>(volume: T, factor: number): T =>
    withSize(volume, fromExtents(volume.shape, extents(volume).map((v) => v * factor) as [number, number, number]));

/**
 * A volume's size as one length: its radius, or a box's largest half width, which Place scales.
 *
 * @param volume - The volume.
 * @returns The length.
 */
const volumeRadius = (volume: VolumeSize) => Math.max(...extents(volume));

/**
 * A new volume of a shape, the size of a sphere of a radius.
 *
 * @param shape - The shape.
 * @param radius - The sphere's radius.
 * @returns Its size.
 */
const makeVolumeSize = (shape: ShapeType, radius: number): VolumeSize =>
    convertSize({ shape: 'sphere', radius }, shape);

export type { ShapeType, VolumeSize };
export { VOLUME_SHAPES, changeShape, convertSize, makeVolumeSize, scaleVolume, volumeRadius, withSize };
