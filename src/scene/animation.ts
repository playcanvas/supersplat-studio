import { sampleTrack } from '@playcanvas/supersplat-viewer/authoring';
import { isKeyed } from '@playcanvas/supersplat-viewer/settings';
import type {
    Animation,
    CameraPose,
    ExperienceSettingsV3,
    GeneratedTrack,
    Track,
    TrackTarget,
    Transform
} from '@playcanvas/supersplat-viewer/settings';

import { cameraPose, lookRotation } from './camera-pose';
import type { Scene } from './ops';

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
 * An animation's tracks, grouped by their target; a camera's node's tracks join the camera's.
 *
 * @param animation - The animation.
 * @param doc - The document, for which nodes place cameras.
 * @returns Its groups.
 */
const groupTracks = (animation: Animation, doc?: ExperienceSettingsV3): TrackGroup[] => {
    const groups = new Map<string, TrackGroup>();
    const cameras = doc?.elements?.camera ?? [];
    animation.tracks.forEach((track, i) => {
        const node = 'node' in track.target ? track.target.node : -1;
        const camera = cameras.findIndex((c) => c.node === node);
        const target: TrackTarget = camera >= 0 ? { camera } : track.target;
        const key = targetKey(target);
        const group = groups.get(key) ?? { key, target, tracks: [] };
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
    visible: 'visibility',
    time: 'sequence time',
    gain: 'gain',
    enabled: 'enabled',
    timeOfDay: 'time of day',
    cloudCoverage: 'cloud cover',
    rotation: 'rotation',
    scale: 'scale',
    brightness: 'brightness',
    contrast: 'contrast',
    distance: 'distance'
};

/** The paths a generated track takes, in words. */
const PATH_NAMES: Record<GeneratedTrack['generate'], string> = { auto: 'Auto', rotate: 'Rotate', figure8: 'Figure 8' };

/**
 * The values a track writes on its target: its keys', or a generated path's position and look-at.
 *
 * @param track - The track.
 * @returns The values' names.
 */
const writtenValues = (track: Track | GeneratedTrack) =>
    isKeyed(track) ? Object.keys(track.keyframes.values) : ['position', 'lookAt'];

/**
 * What a track animates, in words: "Position and look at, field of view"; a generated one, its
 * path: "Camera path: figure 8".
 *
 * @param track - The track.
 * @returns Its label.
 */
const trackLabel = (track: Track | GeneratedTrack) => {
    if (!isKeyed(track)) return `Camera path: ${PATH_NAMES[track.generate].toLowerCase()}`;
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
 * The poses of the cameras an animation moves, at a time on its clock: where its tracks put each
 * camera's node, the point they aim it at (else its focus point), and its fov. A camera only faded
 * isn't moved.
 *
 * @param doc - The document.
 * @param animation - The animation.
 * @param time - Seconds on its clock.
 * @returns Each moved camera's pose, by its index, in its node's parent's space.
 */
const cameraPoses = (doc: ExperienceSettingsV3, animation: Animation, time: number) => {
    const poses = new Map<number, CameraPose>();
    const { transforms, aims } = sampleNodes(doc, animation, time);
    (doc.elements?.camera ?? []).forEach((camera, index) => {
        const fovTrack = animation.tracks.find(
            (t): t is Track => isKeyed(t) && 'camera' in t.target && t.target.camera === index && !!t.keyframes.values.fov
        );
        const transform = transforms.get(camera.node);
        if (!transform && !fovTrack) return;
        const pose = cameraPose(doc, index, transform)!;
        const aim = aims.get(camera.node);
        if (aim) pose.lookAt = aim;
        if (fovTrack) pose.fov = sampleTrack(fovTrack, [time])[0].fov[0];
        poses.set(index, pose);
    });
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
        (t): t is Track => isKeyed(t) && 'camera' in t.target && t.target.camera === camera && !!t.keyframes.values.fade
    );
    return track ? sampleTrack(track, [time])[0].fade[0] : undefined;
};

/**
 * A sound's gain or pitch in an animation at a time, where it keys it.
 *
 * @param animation - The animation.
 * @param sound - The sound's index.
 * @param name - `gain` or `pitch`.
 * @param time - Seconds on its clock.
 * @returns The value, or undefined where the animation doesn't key it.
 */
const soundValue = (animation: Animation, sound: number, name: 'gain' | 'pitch', time: number) => {
    const track = animation.tracks.find(
        (t): t is Track => isKeyed(t) && 'sound' in t.target && t.target.sound === sound && !!t.keyframes.values[name]
    );
    return track ? sampleTrack(track, [time])[0][name][0] : undefined;
};

/**
 * Whether an animation shows a splat at a time, where it keys it.
 *
 * @param animation - The animation.
 * @param splat - The splat's index.
 * @param time - Seconds on its clock.
 * @returns Whether it's visible, or undefined where the animation doesn't key it.
 */
const splatVisible = (animation: Animation, splat: number, time: number) => {
    const track = animation.tracks.find(
        (t): t is Track => isKeyed(t) && 'splat' in t.target && t.target.splat === splat && !!t.keyframes.values.visible
    );
    return track ? sampleTrack(track, [time])[0].visible[0] >= 0.5 : undefined;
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
const nodeTransforms = (doc: ExperienceSettingsV3, animation: Animation, time: number) =>
    sampleNodes(doc, animation, time).transforms;

// The transforms of the nodes an animation moves at a time, and the points it aims nodes at (a
// node keyed by `lookAt` turns toward its point, +Y up), in their parents' space
const sampleNodes = (doc: ExperienceSettingsV3, animation: Animation, time: number) => {
    const transforms = new Map<number, NodeTransform>();
    const aims = new Map<number, [number, number, number]>();
    for (const track of animation.tracks) {
        if (!isKeyed(track) || !('node' in track.target)) continue;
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
            rotation: (values.rotation as NodeTransform['rotation'] | undefined) ?? base.rotation,
            scale: values.scale?.[0] ?? base.scale
        });
        if (values.lookAt) aims.set(index, values.lookAt as [number, number, number]);
    }
    // turned toward their points from where they end up
    aims.forEach((aim, index) => {
        const transform = transforms.get(index)!;
        transform.rotation = lookRotation(transform.position, aim);
    });
    return { transforms, aims };
};

/**
 * The camera whose node an animation moves, if any (at most one does).
 *
 * @param doc - The document.
 * @param animation - The animation.
 * @returns The camera's index, or null.
 */
const posedCamera = (doc: ExperienceSettingsV3, animation: Animation) => {
    const cameras = doc.elements?.camera ?? [];
    const index = cameras.findIndex((camera) =>
        animation.tracks.some(
            (t) =>
                'node' in t.target &&
                t.target.node === camera.node &&
                writtenValues(t).some((n) => n === 'position' || n === 'rotation' || n === 'lookAt')
        )
    );
    return index >= 0 ? index : null;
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
    // as the viewer's timeline: the first listed one that starts, else the first listed, else the first
    const animations = doc.animations ?? [];
    if (!animations.length) return -1;
    const started = (doc.start?.animations ?? []).filter((i) => animations[i]?.controllable);
    if (started.length) return Math.min(...started);
    return Math.max(0, animations.findIndex((a) => a.controllable));
};

export type { NodeTransform, TrackGroup };
export {
    cameraFade,
    soundValue,
    splatVisible,
    cameraPoses,
    groupTracks,
    nodeTransforms,
    posedCamera,
    repeats,
    targetKey,
    timelineIndex,
    trackLabel,
    writtenValues,
    PATH_NAMES
};
