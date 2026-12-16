// A generated collision's inputs: which splats it can be built from, its settings to begin with,
// and where each chosen splat's file is and how its node places it in the collision node's space.

import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { Mat4, Quat, Vec3 } from 'playcanvas';

import type { FitSplat } from '../convert/collision/fit';

import { cameraPose, poseSpace } from './camera-pose';
import { parents } from './ops';
import type { CollisionSettings } from './studio-file';
import { worldMatrix } from './transform';

const TRANSFORM_VALUES = ['position', 'rotation', 'lookAt', 'scale'];

/**
 * Why a splat can't be built into collision, or null when it can: voxels are baked once, so a splat
 * that moves would leave its collision where it started. One moves when an animation keys its
 * node's transform or an ancestor's, and an animated splat (GSAF) moves on its own.
 *
 * @param doc - The document.
 * @param index - The splat element.
 * @returns The reason, in words, or null.
 */
const splatMoves = (doc: ExperienceSettingsV3, index: number): string | null => {
    const splat = doc.elements?.splat?.[index];
    if (!splat) return null;
    if (doc.assets.gsplat?.[splat.gsplat]?.format === 'gsaf') return 'An animated splat';
    const parent = parents(doc);
    const chain = new Set<number>();
    for (let i = splat.node; i >= 0; i = parent[i]) chain.add(i);
    const keyed = (doc.animations ?? []).some((animation) =>
        animation.tracks.some(
            (track) =>
                'node' in track.target &&
                chain.has(track.target.node) &&
                Object.keys(track.keyframes.values).some((name) => TRANSFORM_VALUES.includes(name))
        )
    );
    return keyed ? 'Moves in an animation' : null;
};

/**
 * A node's transform in another's space, as translation, rotation and uniform scale.
 *
 * @param world - The node's world matrix.
 * @param space - The other's world matrix.
 * @returns The transform.
 */
const transformIn = (world: Mat4, space: Mat4): FitSplat['transform'] => {
    const m = space.clone().invert().mul(world);
    const t = m.getTranslation();
    const q = new Quat().setFromMat4(m);
    return { translation: [t.x, t.y, t.z], rotation: [q.x, q.y, q.z, q.w], scale: m.getScale().x };
};

/**
 * A new generated collision's settings, by element index: every splat that doesn't move, seeded at
 * the start camera (a likely walkable spot) or else the collision node's origin, no volumes yet; and
 * where to fit its include volume from: the point the start camera looks at, since the cluster filter
 * keeps what's connected to the occupied space nearest it, and from a camera out in the air that can
 * be a floater beside it.
 *
 * @param doc - The document.
 * @param space - The collision node's world matrix.
 * @returns The settings, and the fit's seed, in the collision node's space.
 */
const startingSettings = (doc: ExperienceSettingsV3, space: Mat4) => {
    const start = doc.start?.camera;
    const pose = start === undefined ? undefined : cameraPose(doc, start);
    const into = new Mat4();
    if (pose) {
        const parentNode = poseSpace(doc, start!);
        if (parentNode >= 0) into.copy(worldMatrix(doc, parentNode, parents(doc)));
    }
    into.mul2(space.clone().invert(), into);
    const point = (p: number[] | undefined) => {
        const v = into.transformPoint(new Vec3(...(p ?? [0, 0, 0])));
        return [v.x, v.y, v.z].map((n) => Math.round(n * 1000) / 1000) as [number, number, number];
    };
    const settings: CollisionSettings<number> = {
        splats: (doc.elements?.splat ?? []).flatMap((_, i) => (splatMoves(doc, i) ? [] : [i])),
        scene: 'outdoor',
        seed: pose ? point(pose.position) : [0, 0, 0]
    };
    return { settings, fitSeed: pose ? point(pose.lookAt) : settings.seed };
};

// a path with its '.' and '..' parts resolved
const normalise = (path: string) =>
    path
        .split('/')
        .reduce<string[]>((parts, part) => {
            if (part === '..') parts.pop();
            else if (part && part !== '.') parts.push(part);
            return parts;
        }, [])
        .join('/');

/**
 * Each splat's file as the viewer shows it (its proxy until it's built), relative to the project
 * folder, with its node's transform in the collision node's space.
 *
 * @param shown - The document as the viewer shows it.
 * @param build - The build folder's path in the project folder.
 * @param splats - The splat elements.
 * @param space - The collision node's world matrix.
 * @returns The splats, for the fit.
 */
const fitSplats = (shown: ExperienceSettingsV3, build: string, splats: number[], space: Mat4): FitSplat[] => {
    const parent = parents(shown);
    return splats.flatMap((i) => {
        const splat = shown.elements?.splat?.[i];
        const url = splat && shown.assets.gsplat?.[splat.gsplat]?.url;
        if (!splat || !url) return [];
        const path = normalise(`${build}/${shown.baseUrl ?? ''}/${url.split('?')[0]}`);
        return [{ path, transform: transformIn(worldMatrix(shown, splat.node, parent), space) }];
    });
};

export { fitSplats, splatMoves, startingSettings };
