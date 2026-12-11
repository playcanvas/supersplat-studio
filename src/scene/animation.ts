import { sampleTrack } from '@playcanvas/supersplat-viewer/authoring';
import type {
    Animation,
    CameraPose,
    ExperienceSettingsV3,
    Track,
    TrackTarget,
    Transform
} from '@playcanvas/supersplat-viewer/settings';

import type { Scene } from './ops';
import { toEuler } from './transform';

// An animation as the timeline shows it: its tracks grouped by what they animate, each track's
// keys and the repeats of a track shorter than its clock, and the cameras' poses at a time.

/** A target's tracks in an animation, in the order they first appear. */
type TrackGroup = { key: string; target: TrackTarget; tracks: number[] };

/** The key a target is grouped by, such as `camera:0` or `setting:background.skybox`. */
const targetKey = (target: TrackTarget) => {
    const [kind, value] = Object.entries(target)[0] as [string, number | string];
    return `${kind}:${value}`;
};

/**
 * An animation's tracks, grouped by their target.
 *
 * @param animation - The animation.
 * @returns Its groups.
 */
const groupTracks = (animation: Animation): TrackGroup[] => {
    const groups = new Map<string, TrackGroup>();
    animation.tracks.forEach((track, i) => {
        const key = targetKey(track.target);
        const group = groups.get(key) ?? { key, target: track.target, tracks: [] };
        group.tracks.push(i);
        groups.set(key, group);
    });
    return [...groups.values()];
};

// each value's name in words
const VALUE_NAMES: Record<string, string> = {
    position: 'position',
    lookAt: 'look at',
    fov: 'field of view',
    fade: 'fade',
    opacity: 'opacity',
    time: 'sequence time',
    gain: 'gain',
    strength: 'strength',
    timeOfDay: 'time of day',
    cloudCoverage: 'cloud cover',
    rotation: 'rotation',
    scale: 'scale',
    brightness: 'brightness',
    contrast: 'contrast',
    distance: 'distance'
};

/**
 * What a track animates, in words: "Position and look at, field of view".
 *
 * @param track - The track.
 * @returns Its label.
 */
const trackLabel = (track: Track) => {
    const names = Object.keys(track.keyframes.values);
    const words =
        names.includes('position') && names.includes('lookAt')
            ? [
                  'position and look at',
                  ...names.filter((n) => n !== 'position' && n !== 'lookAt').map((n) => VALUE_NAMES[n] ?? n)
              ]
            : names.map((n) => VALUE_NAMES[n] ?? n);
    const text = words.join(', ');
    return text.charAt(0).toUpperCase() + text.slice(1);
};

/**
 * Where a track's keys come round again on a longer clock: for a repeating or bouncing track
 * shorter than its animation, each key's times in the later passes, up to the clock's end, as
 * the viewer's loopTime maps the clock onto the track.
 *
 * @param track - The track.
 * @param clock - Its animation's duration.
 * @returns The times, apart from the first pass's.
 */
const repeats = (track: Track, clock: number): number[] => {
    const { duration, loopMode } = track;
    if (loopMode === 'none' || duration <= 0 || duration >= clock) return [];
    const times: number[] = [];
    for (let pass = 1; pass * duration < clock; pass++) {
        for (const t of track.keyframes.times) {
            const at = pass * duration + (loopMode === 'pingpong' && pass % 2 ? duration - t : t);
            if (at <= clock + 1e-9) times.push(at);
        }
    }
    return times;
};

/**
 * The poses of the cameras an animation moves, at a time on its clock: each camera's own pose,
 * with what its tracks write at that time. A camera only faded isn't moved.
 *
 * @param doc - The document.
 * @param animation - The animation.
 * @param time - Seconds on its clock.
 * @returns Each moved camera's pose, by its index, in its node's space.
 */
const cameraPoses = (doc: ExperienceSettingsV3, animation: Animation, time: number) => {
    const poses = new Map<number, CameraPose>();
    for (const track of animation.tracks) {
        if (!('camera' in track.target)) continue;
        const { values: written } = track.keyframes;
        if (!written.position && !written.lookAt && !written.fov) continue;
        const index = track.target.camera;
        const camera = doc.elements?.camera?.[index];
        if (!camera) continue;
        const pose = poses.get(index) ?? { position: camera.position, lookAt: camera.lookAt, fov: camera.fov };
        const [values] = sampleTrack(track, [time]);
        poses.set(index, {
            position: (values.position as CameraPose['position'] | undefined) ?? pose.position,
            lookAt: (values.lookAt as CameraPose['lookAt'] | undefined) ?? pose.lookAt,
            fov: values.fov?.[0] ?? pose.fov
        });
    }
    return poses;
};

/**
 * A camera's fade at a time on an animation's clock (0 clear, 1 black).
 *
 * @param animation - The animation.
 * @param camera - The camera's index.
 * @param time - Seconds on its clock.
 * @returns The fade, or undefined where the animation doesn't fade the camera.
 */
const cameraFade = (animation: Animation, camera: number, time: number) => {
    const track = animation.tracks.find(
        (t) => 'camera' in t.target && t.target.camera === camera && t.keyframes.values.fade
    );
    return track ? sampleTrack(track, [time])[0].fade[0] : undefined;
};

/** A node's transform with every part given, rotation in Euler degrees. */
type NodeTransform = Required<Transform>;

/**
 * The transforms of the nodes an animation moves, at a time on its clock: each node's own, with
 * what its tracks write at that time.
 *
 * @param doc - The document.
 * @param animation - The animation.
 * @param time - Seconds on its clock.
 * @returns Each moved node's transform, by its index, in its parent's space.
 */
const nodeTransforms = (doc: ExperienceSettingsV3, animation: Animation, time: number) => {
    const transforms = new Map<number, NodeTransform>();
    for (const track of animation.tracks) {
        if (!('node' in track.target)) continue;
        const index = track.target.node;
        const node = doc.nodes[index];
        if (!node) continue;
        const own = node.transform ?? {};
        const base = transforms.get(index) ?? {
            position: own.position ?? [0, 0, 0],
            rotation: own.rotation ?? [0, 0, 0],
            scale: own.scale ?? 1
        };
        const [values] = sampleTrack(track, [time]);
        transforms.set(index, {
            position: (values.position as NodeTransform['position'] | undefined) ?? base.position,
            rotation: values.rotation ? toEuler(values.rotation) : base.rotation,
            scale: values.scale?.[0] ?? base.scale
        });
    }
    return transforms;
};

/**
 * The camera whose pose an animation moves, if any (at most one does).
 *
 * @param animation - The animation.
 * @returns The camera's index, or null.
 */
const posedCamera = (animation: Animation) => {
    const track = animation.tracks.find((t) => 'camera' in t.target && t.keyframes.values.position);
    return track && 'camera' in track.target ? track.target.camera : null;
};

/**
 * The animation a timeline shows: the one with an id, or while there is none (or it's gone), the
 * one the experience shows first.
 *
 * @param scene - The document and its ids.
 * @param id - The animation's id, or null.
 * @returns Its index, or -1 when there are no animations.
 */
const timelineIndex = ({ doc, ids }: Scene, id: string | null) => {
    const found = ids.animations.findIndex((a) => a.id === id);
    if (found >= 0) return found;
    const count = doc.animations?.length ?? 0;
    return count ? Math.min(doc.start?.timeline ?? doc.start?.animations?.[0] ?? 0, count - 1) : -1;
};

export type { NodeTransform, TrackGroup };
export { cameraFade, cameraPoses, groupTracks, nodeTransforms, posedCamera, repeats, targetKey, timelineIndex, trackLabel };
