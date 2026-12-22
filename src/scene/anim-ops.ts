// Animation edits: adding, duplicating and deleting animations, their lengths, and the keys on their
// tracks. Keys are addressed by their ids in the scene's id table, so a selection follows its keys
// through sorting and undo. Every function is pure: it returns a new scene sharing what it didn't
// change, or a reason it can't be done.
//
// The rules: a key that lands on another replaces it; two keys at one time are a cut, made only by
// cutAt; a cut keeps a key either side, so one left at a track's end becomes its inner half; a
// track left with no keys is removed.

import { generatedTrack, playedAnimation, sampleTrack } from '@playcanvas/supersplat-viewer/authoring';
import type { PlayedAnimation } from '@playcanvas/supersplat-viewer/authoring';
import { isKeyed, isLocked } from '@playcanvas/supersplat-viewer/settings';
import type {
    Animation,
    CameraPose,
    ExperienceSettingsV3,
    GeneratedTrack,
    SceneBounds,
    Track,
    TrackTarget,
    Transform
} from '@playcanvas/supersplat-viewer/settings';
import { Vec3 } from 'playcanvas';

import { writtenValues } from './animation';
import { cameraPose, lookRotation, poseSpace } from './camera-pose';
import { setStarted } from './events';
import { elementLabel } from './names';
import { addCameraNode, addLookAtTarget, dropMap, makeAnimationIds, moveNode, newId, parents, rewrite } from './ops';
import type { Scene } from './ops';
import { carryBetween, worldMatrix } from './transform';

/** Frames a second an animation is shown and snapped in, when it doesn't say. */
const DEFAULT_FRAME_RATE = 30;

/** Times closer than this are the same time. */
const EPSILON = 1e-6;

const same = (a: number, b: number) => Math.abs(a - b) < EPSILON;

/** The frames a second an animation's keys sit on. */
const frameRate = (animation: Animation) => animation.frameRate ?? DEFAULT_FRAME_RATE;

/** One key of a track: its id, time and values by name. */
type Key = { id: string; time: number; values: Record<string, number[]> };

/** Keys copied from tracks, by what each track writes, with times from the earliest. */
type KeyClip = { track: string; offset: number; values: Record<string, number[]> }[];

/** An edit that leaves keys selected: the scene, and the keys to select, and what to tell the user. */
type KeyEdit = { scene: Scene; selection: string[]; message?: string };

// what a track writes: keys copy between tracks that write the same values on the same target
const signature = (track: Track | GeneratedTrack) =>
    `${JSON.stringify(track.target)} ${writtenValues(track).sort().join(',')}`;

// a track's keys with their ids; a generated one has none
const keysOf = (track: Track | GeneratedTrack, ids: readonly string[]): Key[] => {
    if (!isKeyed(track)) return [];
    const { times, values } = track.keyframes;
    return times.map((time, k) => ({
        id: ids[k],
        time,
        values: Object.fromEntries(
            Object.entries(values).map(([name, list]) => {
                const size = list.length / times.length;
                return [name, list.slice(k * size, (k + 1) * size)];
            })
        )
    }));
};

// Keys back into a track, in time order (a cut's halves keep theirs). Keys within EPSILON share a
// time; a time keeps at most two, the first and last; and a cut at either end keeps its inner half
const withKeys = (track: Track, keys: Key[]): { track: Track; ids: string[] } => {
    const sorted = [...keys].sort((a, b) => a.time - b.time);
    const groups: Key[][] = [];
    for (const key of sorted) {
        const group = groups[groups.length - 1];
        if (group && same(group[0].time, key.time)) group.push({ ...key, time: group[0].time });
        else groups.push([key]);
    }
    const kept = groups.flatMap((group, g) => {
        if (group.length === 1) return group;
        if (g === groups.length - 1) return [group[0]];
        if (g === 0) return [group[group.length - 1]];
        return [group[0], group[group.length - 1]];
    });
    const names = Object.keys(track.keyframes.values);
    return {
        track: {
            ...track,
            keyframes: {
                times: kept.map((k) => k.time),
                values: Object.fromEntries(names.map((name) => [name, kept.flatMap((k) => k.values[name])]))
            }
        },
        ids: kept.map((k) => k.id)
    };
};

// A time within a track, settled onto its frame when float error put it just off one
const tidy = (time: number, fps: number, duration: number) => {
    const frame = Math.round(time * fps);
    const settled = Math.abs(time * fps - frame) < EPSILON ? frame / fps : time;
    return Math.min(duration, Math.max(0, settled));
};

// Rewrites an animation's tracks: `change` gives a track's new keys, or null to leave it. A track
// left with no keys goes
const editTracks = (
    { doc, ids }: Scene,
    index: number,
    change: (track: Track, keys: Key[]) => Key[] | null
): Scene => {
    const animation = doc.animations![index];
    const animationIds = ids.animations[index];
    const tracks: (Track | GeneratedTrack)[] = [];
    const trackIds: Scene['ids']['animations'][number]['tracks'] = [];
    let changed = false;
    animation.tracks.forEach((track, t) => {
        const next = isKeyed(track) ? change(track, keysOf(track, animationIds.tracks[t].keys)) : null;
        if (!next) {
            tracks.push(track);
            trackIds.push(animationIds.tracks[t]);
            return;
        }
        changed = true;
        if (!next.length) return;
        const built = withKeys(track as Track, next);
        tracks.push(built.track);
        trackIds.push({ id: animationIds.tracks[t].id, keys: built.ids });
    });
    if (!changed) return { doc, ids };
    const animations = doc.animations!.slice();
    animations[index] = { ...animation, tracks };
    const idList = ids.animations.slice();
    idList[index] = { ...animationIds, tracks: trackIds };
    return { doc: { ...doc, animations }, ids: { ...ids, animations: idList } };
};

// moved keys land: the ones they land on go
const land = (staying: Key[], landing: Key[]) => [
    ...staying.filter((k) => !landing.some((l) => same(l.time, k.time))),
    ...landing
];

/**
 * Where keys moved by a delta may go: the delta kept so every key stays within its track, and the
 * keys they would land on, which the move replaces.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param ids - The keys moved.
 * @param delta - Seconds.
 * @param copy - Whether the keys are copied, leaving the originals.
 * @returns The delta allowed and the keys landed on.
 */
const constrainMove = ({ doc, ids }: Scene, index: number, keyIds: readonly string[], delta: number, copy: boolean) => {
    const moving = new Set(keyIds);
    const tracks = doc.animations![index].tracks.map((track, t) => ({
        track,
        keys: keysOf(track, ids.animations[index].tracks[t].keys)
    }));
    let d = delta;
    for (const { track, keys } of tracks) {
        const times = keys.filter((k) => moving.has(k.id)).map((k) => k.time);
        if (!times.length) continue;
        d = Math.max(d, -Math.min(...times));
        d = Math.min(d, track.duration - Math.max(...times));
    }
    const collisions = tracks.flatMap(({ keys }) => {
        const landing = keys.filter((k) => moving.has(k.id)).map((k) => k.time + d);
        return keys
            .filter((k) => (copy || !moving.has(k.id)) && landing.some((t) => same(t, k.time)))
            .map((k) => k.id);
    });
    return { delta: d, collisions };
};

/**
 * Moves or copies keys by a delta, kept within their tracks; the keys they land on go.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param ids - The keys.
 * @param delta - Seconds.
 * @param copy - Whether to copy them, leaving the originals.
 * @returns The scene, with the moved keys or the copies selected.
 */
const moveKeys = (scene: Scene, index: number, keyIds: readonly string[], delta: number, copy: boolean): KeyEdit => {
    const fps = frameRate(scene.doc.animations![index]);
    const d = constrainMove(scene, index, keyIds, delta, copy).delta;
    const moving = new Set(keyIds);
    const selection: string[] = [];
    const next = editTracks(scene, index, (track, keys) => {
        const moved = keys.filter((k) => moving.has(k.id));
        if (!moved.length) return null;
        const landing = moved.map((k) => ({
            ...k,
            id: copy ? newId() : k.id,
            time: tidy(k.time + d, fps, track.duration)
        }));
        selection.push(...landing.map((k) => k.id));
        return land(copy ? keys : keys.filter((k) => !moving.has(k.id)), landing);
    });
    return { scene: next, selection };
};

/**
 * Deletes keys. A track left with none goes.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param ids - The keys.
 * @returns The scene.
 */
const deleteKeys = (scene: Scene, index: number, keyIds: readonly string[]): Scene => {
    const gone = new Set(keyIds);
    return editTracks(scene, index, (_, keys) => (keys.some((k) => gone.has(k.id)) ? keys.filter((k) => !gone.has(k.id)) : null));
};

/**
 * Copies keys, for pasting into tracks that write the same values on the same target, in this
 * animation or another.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param ids - The keys.
 * @returns The copied keys, or null when none were given.
 */
const copyKeys = ({ doc, ids }: Scene, index: number, keyIds: readonly string[]): KeyClip | null => {
    const chosen = new Set(keyIds);
    const picked = doc.animations![index].tracks.flatMap((track, t) =>
        keysOf(track, ids.animations[index].tracks[t].keys)
            .filter((k) => chosen.has(k.id))
            .map((k) => ({ track: signature(track), time: k.time, values: k.values }))
    );
    if (!picked.length) return null;
    const first = Math.min(...picked.map((k) => k.time));
    return picked.map(({ track, time, values }) => ({ track, offset: time - first, values }));
};

/**
 * Pastes copied keys from a time, each into the track that writes what its track wrote. Keys past
 * a track's end are left out; the keys they land on go.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param clip - The copied keys.
 * @param time - Where the earliest goes, seconds.
 * @returns The scene with the pasted keys selected, or why nothing could be pasted.
 */
const pasteKeys = (scene: Scene, index: number, clip: KeyClip, time: number): KeyEdit | string => {
    const fps = frameRate(scene.doc.animations![index]);
    const selection: string[] = [];
    const next = editTracks(scene, index, (track, keys) => {
        const into = signature(track);
        const landing = clip
            .filter((c) => c.track === into && time + c.offset <= track.duration + EPSILON)
            .map((c) => ({ id: newId(), time: tidy(time + c.offset, fps, track.duration), values: c.values }));
        if (!landing.length) return null;
        selection.push(...landing.map((k) => k.id));
        return land(keys, landing);
    });
    return selection.length ? { scene: next, selection } : 'No track here takes these keys';
};

/**
 * Duplicates keys just after themselves: the copies start a frame after the last.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param ids - The keys.
 * @returns The scene with the copies selected, or why it can't be done.
 */
const duplicateKeys = (scene: Scene, index: number, keyIds: readonly string[]): KeyEdit | string => {
    const clip = copyKeys(scene, index, keyIds);
    if (!clip) return 'No keys are selected';
    const chosen = new Set(keyIds);
    const times = scene.doc.animations![index].tracks.flatMap((track, t) =>
        keysOf(track, scene.ids.animations[index].tracks[t].keys)
            .filter((k) => chosen.has(k.id))
            .map((k) => k.time)
    );
    const fps = frameRate(scene.doc.animations![index]);
    const result = pasteKeys(scene, index, clip, Math.max(...times) + 1 / fps);
    return typeof result === 'string' ? 'There’s no room after these keys' : result;
};

/**
 * Cuts tracks at a time: a key there splits into two with its values, or where there is none, two
 * keys hold the curve's value. A track needs keys before and after the time; one already cut
 * there is left.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param tracks - The tracks' indices.
 * @param time - Seconds.
 * @returns The scene with each cut's second half selected, or why nothing was cut.
 */
const cutAt = (scene: Scene, index: number, tracks: readonly number[], time: number): KeyEdit | string => {
    const chosen = new Set(tracks.map((t) => scene.doc.animations![index].tracks[t]));
    const selection: string[] = [];
    const next = editTracks(scene, index, (track, keys) => {
        if (!chosen.has(track) || time > track.duration) return null;
        const at = keys.filter((k) => same(k.time, time));
        const before = keys.some((k) => k.time < time - EPSILON);
        const after = keys.some((k) => k.time > time + EPSILON);
        if (at.length > 1 || !before || !after) return null;
        const t = at[0]?.time ?? time;
        const values = at[0]?.values ?? sampleTrack(track, [t])[0];
        const second = { id: newId(), time: t, values };
        selection.push(second.id);
        return at.length ? [...keys, second] : [...keys, { id: newId(), time: t, values }, second];
    });
    return selection.length ? { scene: next, selection } : 'A cut needs keys before and after it';
};

/**
 * Removes a cut, keeping one half: the other goes.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param keep - The half kept.
 * @returns The scene.
 */
const removeCut = (scene: Scene, index: number, keep: string): Scene =>
    editTracks(scene, index, (_, keys) => {
        const kept = keys.find((k) => k.id === keep);
        const other = kept && keys.find((k) => k.id !== keep && k.time === kept.time);
        return other ? keys.filter((k) => k !== other) : null;
    });

// --- keying ---

/** The values a node's transform is keyed as; a node looking at another has no `rotation`, and its own `roll`. */
const TRANSFORM_NAMES = ['position', 'rotation', 'scale'] as const;

const sameTarget = (a: TrackTarget, b: TrackTarget) => JSON.stringify(a) === JSON.stringify(b);

// a target's tracks in an animation that write any of `names`
const targetTracks = (animation: Animation, target: TrackTarget, names: readonly string[]) =>
    animation.tracks.flatMap((track, t) =>
        sameTarget(track.target, target) && writtenValues(track).some((n) => names.includes(n)) ? [t] : []
    );

/**
 * How a target's value is animated at a time: not at all, animated, or keyed there.
 *
 * @param animation - The animation.
 * @param target - What the value is on.
 * @param name - The value.
 * @param time - Seconds.
 * @returns Its state.
 */
const valueKeyState = (animation: Animation, target: TrackTarget, name: string, time: number) => {
    const track = targetTracks(animation, target, [name]).map((t) => animation.tracks[t])[0];
    if (!track) return 'none' as const;
    if (!isKeyed(track)) return 'animated' as const;
    return track.keyframes.times.some((k) => same(k, time)) ? ('keyed' as const) : ('animated' as const);
};

// Keys a target's values at a time: into each of its tracks, the values it writes, replacing a key
// there (on a cut, the half among `prefer`, else the second); or, where none writes them, into a
// new track writing them all, as long as the animation
const keyValues = (
    scene: Scene,
    index: number,
    target: TrackTarget,
    values: Record<string, number[]>,
    time: number,
    prefer: ReadonlySet<string>,
    interpolation: Track['interpolation'] = 'spline'
): KeyEdit | string => {
    const animation = scene.doc.animations![index];
    const tracks = targetTracks(animation, target, Object.keys(values));
    if (tracks.some((t) => !isKeyed(animation.tracks[t]))) {
        return 'Its camera path is generated: turn it into keys in the animation to key it';
    }
    if (!tracks.length) {
        if (time > animation.duration + EPSILON) return 'The playhead is past the animation’s end';
        const track: Track = {
            target,
            duration: animation.duration,
            loopMode: animation.loopMode,
            interpolation,
            keyframes: { times: [time], values }
        };
        const key = newId();
        const animations = scene.doc.animations!.slice();
        animations[index] = { ...animation, tracks: [...animation.tracks, track] };
        const idList = scene.ids.animations.slice();
        idList[index] = { ...idList[index], tracks: [...idList[index].tracks, { id: newId(), keys: [key] }] };
        return {
            scene: { doc: { ...scene.doc, animations }, ids: { ...scene.ids, animations: idList } },
            selection: [key]
        };
    }
    const past = tracks.find((t) => time > animation.tracks[t].duration + EPSILON);
    if (past !== undefined) return `The track ends at frame ${frameOf(animation, animation.tracks[past].duration)}`;
    const selection: string[] = [];
    const chosen = new Set(tracks.map((t) => animation.tracks[t]));
    const next = editTracks(scene, index, (track, keys) => {
        if (!chosen.has(track)) return null;
        const written = Object.fromEntries(
            Object.keys(track.keyframes.values).flatMap((n) => (values[n] ? [[n, values[n]]] : []))
        );
        const at = keys.filter((k) => same(k.time, time));
        const hit = at.find((k) => prefer.has(k.id)) ?? at[at.length - 1];
        if (hit) {
            selection.push(hit.id);
            return keys.map((k) => (k === hit ? { ...k, values: { ...k.values, ...written } } : k));
        }
        // a value the track writes and these don't give holds its curve there
        const held = sampleTrack(track, [time])[0];
        const key = {
            id: newId(),
            time: tidy(time, frameRate(animation), track.duration),
            values: { ...held, ...written }
        };
        selection.push(key.id);
        return [...keys, key];
    });
    return { scene: next, selection };
};

// Removes a target's keys at a time, from each of its tracks writing `names` (both halves of a cut)
const unkeyValues = (scene: Scene, index: number, target: TrackTarget, names: readonly string[], time: number) => {
    const animation = scene.doc.animations![index];
    const chosen = new Set(targetTracks(animation, target, names).map((t) => animation.tracks[t]));
    return editTracks(scene, index, (track, keys) =>
        chosen.has(track) && keys.some((k) => same(k.time, time)) ? keys.filter((k) => !same(k.time, time)) : null
    );
};

const cameraName = (scene: Scene, camera: number) => elementLabel(scene.doc, 'camera', camera);

// Why a camera the visitor moves can't be keyed: only a locked camera is animated
const userControlled = (scene: Scene, camera: number) =>
    `${cameraName(scene, camera)} is user controlled: turn off User controlled in its Controls to animate it`;

/**
 * A locked camera, "Tour" (numbered if taken), at a camera's pose beside it, handing the view to it
 * when the visitor takes over: what a new experience's Idle path moves. It looks at a node of its
 * own where the camera looks, and is that node's child, so its path and keys are relative to it:
 * moving the target moves the shot.
 *
 * @param scene - The document and its ids.
 * @param camera - The camera it hands over to.
 * @returns The scene and the new camera's index.
 */
const addTourCamera = (scene: Scene, camera: number) => {
    const cameras = scene.doc.elements?.camera ?? [];
    const cam = cameras[camera];
    const names = new Set(cameras.map((_, i) => cameraName(scene, i)));
    let name = 'Tour';
    for (let n = 2; names.has(name); n++) name = `Tour ${n}`;
    const added = addCameraNode(scene, poseSpace(scene.doc, camera), cameraPose(scene.doc, camera)!);
    const { doc } = added.scene;
    const tour = doc.elements!.camera!.length - 1;
    const made = doc.elements!.camera![tour];
    const camerasNext = doc.elements!.camera!.slice();
    // named by its node, as components are
    camerasNext[tour] = {
        ...made,
        ...(cam.look !== undefined && { look: cam.look }),
        controls: { modes: [], takeover: camera }
    };
    const nodes = doc.nodes.slice();
    nodes[made.node] = { ...nodes[made.node], name };
    // looking at a node of its own, where the camera looks, which its path turns about
    const aimed = addLookAtTarget(
        { ...added.scene, doc: { ...doc, nodes, elements: { ...doc.elements, camera: camerasNext } } },
        made.node
    );
    // under it, staying where it is
    const rigged = moveNode(aimed.scene, made.node, aimed.target);
    return { scene: typeof rigged === 'string' ? aimed.scene : rigged, camera: tour };
};

/**
 * Keys a camera's pose at a time: its node's position, and its rotation turned to the pose's
 * look-at point (none for a node looking at another, which turns it), and its fov, as their
 * tracks write them, or in new tracks. Refused on a camera the visitor moves, which isn't
 * animated, or when the time is past a track's end. An animation moves any number of cameras.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param camera - The camera's index.
 * @param time - Seconds.
 * @param pose - The pose, in its node's parent's space.
 * @param prefer - Keys to replace first, as the selection.
 * @returns The scene with the keys set selected, or why it can't be done.
 */
const keyPose = (
    scene: Scene,
    index: number,
    camera: number,
    time: number,
    pose: CameraPose,
    prefer: ReadonlySet<string> = new Set()
): KeyEdit | string => {
    if (!scene.doc.elements?.camera?.[camera]) return 'There is no such camera';
    if (!isLocked(scene.doc.elements.camera[camera])) return userControlled(scene, camera);
    const cam = scene.doc.elements.camera[camera];
    const values: Record<string, number[]> = { position: [...pose.position] };
    if (!scene.doc.nodes[cam.node]?.lookAt) values.rotation = [...lookRotation(pose.position, pose.lookAt)];
    const placed = keyValues(scene, index, { node: cam.node }, values, time, prefer);
    if (typeof placed === 'string') return placed;
    const lens = keyValues(placed.scene, index, { camera }, { fov: [pose.fov] }, time, prefer);
    if (typeof lens === 'string') return lens;
    return { scene: lens.scene, selection: [...placed.selection, ...lens.selection] };
};

/**
 * Keys a node's transform at a time, as its tracks write it, or in a new track writing position,
 * rotation and scale (no rotation for a node looking at another, which turns it). Refused on a
 * camera's node, or the node a locked camera looks at, when the visitor moves the camera, or when
 * a generated path moves it; or when the time is past a track's end.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param node - The node's index.
 * @param time - Seconds.
 * @param transform - The transform, in its parent's space, rotation in Euler degrees.
 * @param prefer - Keys to replace first, as the selection.
 * @returns The scene with the keys set selected, or why it can't be done.
 */
const keyTransform = (
    scene: Scene,
    index: number,
    node: number,
    time: number,
    transform: Required<Transform>,
    prefer: ReadonlySet<string> = new Set()
): KeyEdit | string => {
    const refused = movedCameraRefusal(scene, index, node);
    if (refused) return refused;
    const values: Record<string, number[]> = { position: [...transform.position], scale: [transform.scale] };
    if (!scene.doc.nodes[node]?.lookAt) values.rotation = [...transform.rotation];
    return keyValues(scene, index, { node }, values, time, prefer);
};

// Why keying a node would move a camera it mustn't: one the visitor moves isn't animated, and a
// camera's node a generated path moves takes no keys (the node it looks at may). Undefined when it
// may
const movedCameraRefusal = (scene: Scene, index: number, node: number) => {
    const cameras = scene.doc.elements?.camera ?? [];
    // the camera on it, and the locked ones looking at it
    const moved = cameras.flatMap((c, i) =>
        c.node === node || (isLocked(c) && scene.doc.nodes[c.node]?.lookAt?.node === node) ? [i] : []
    );
    const free = moved.find((i) => !isLocked(cameras[i]));
    if (free !== undefined) return userControlled(scene, free);
    // a generated path moves the camera's node
    const tracks = scene.doc.animations![index].tracks;
    if (tracks.some((t) => !isKeyed(t) && t.target.node === node)) {
        return 'Its camera path is generated: turn it into keys in the animation to key it';
    }
    return undefined;
};

/**
 * Keys the roll of a node looking at another at a time, in its roll track or a new one. Refused
 * as keying the node's transform is.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param node - The node's index.
 * @param time - Seconds.
 * @param roll - Degrees.
 * @param prefer - Keys to replace first, as the selection.
 * @returns The scene with the key set selected, or why it can't be done.
 */
const keyRoll = (
    scene: Scene,
    index: number,
    node: number,
    time: number,
    roll: number,
    prefer: ReadonlySet<string> = new Set()
): KeyEdit | string => {
    if (!scene.doc.nodes[node]?.lookAt) return 'Only a node looking at another rolls';
    const refused = movedCameraRefusal(scene, index, node);
    if (refused) return refused;
    return keyValues(scene, index, { node }, { roll: [roll] }, time, prefer);
};

/**
 * Keys a camera's fade at a time (0 clear, 1 black), in its fade track or a new linear one, so a
 * fade ramps evenly. Refused when the time is past the track's end.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param camera - The camera's index.
 * @param time - Seconds.
 * @param fade - The fade.
 * @returns The scene with the key set selected, or why it can't be done.
 */
const keyFade = (scene: Scene, index: number, camera: number, time: number, fade: number): KeyEdit | string =>
    keyValues(scene, index, { camera }, { fade: [fade] }, time, new Set(), 'linear');

/**
 * Keys a sound's gain or pitch at a time, in its track or a new linear one, so a fade or a rev
 * ramps evenly. Refused when the time is past the track's end.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param sound - The sound's index.
 * @param name - `gain` or `pitch`.
 * @param time - Seconds.
 * @param value - The value.
 * @returns The scene with the key set selected, or why it can't be done.
 */
const keySound = (
    scene: Scene,
    index: number,
    sound: number,
    name: 'gain' | 'pitch',
    time: number,
    value: number
): KeyEdit | string => keyValues(scene, index, { sound }, { [name]: [value] }, time, new Set(), 'linear');

/**
 * Keys whether a splat shows at a time, in a step track, so each key switches it and plays its
 * transition.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param splat - The splat's index.
 * @param time - Seconds.
 * @param visible - Whether it shows from then.
 * @returns The scene with the key set selected, or why it can't be done.
 */
const keyVisible = (scene: Scene, index: number, splat: number, time: number, visible: boolean): KeyEdit | string =>
    keyValues(scene, index, { splat }, { visible: [visible ? 1 : 0] }, time, new Set(), 'step');

/**
 * Removes a camera's pose keys (its node's place and its fov) or its fade keys, a node's transform keys or its roll keys, a splat's visible keys, or a sound's
 * gain or pitch keys, at a time.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param target - The camera, node or splat, or a sound and the value.
 * @param time - Seconds.
 * @param fade - Whether it's a camera's fade keys that go, not its pose keys.
 * @returns The scene.
 */
const unkey = (
    scene: Scene,
    index: number,
    target:
        | { camera: number }
        | { node: number; name?: 'roll' }
        | { splat: number }
        | { sound: number; name: string },
    time: number,
    fade = false
) => {
    if ('sound' in target) return unkeyValues(scene, index, { sound: target.sound }, [target.name], time);
    if ('splat' in target) return unkeyValues(scene, index, target, ['visible'], time);
    if ('node' in target) {
        return unkeyValues(scene, index, { node: target.node }, target.name ? [target.name] : TRANSFORM_NAMES, time);
    }
    if (fade) return unkeyValues(scene, index, target, ['fade'], time);
    const node = scene.doc.elements?.camera?.[target.camera]?.node;
    const lens = unkeyValues(scene, index, target, ['fov'], time);
    if (node === undefined) return lens;
    return unkeyValues(lens, index, { node }, ['position', 'rotation', 'roll'], time);
};

// --- animations ---

/** A new animation's length, seconds. */
const NEW_DURATION = 5;

// a name no animation has, from a base: "Animation 3", "Tour copy 2"
const freeName = (animations: readonly Animation[], base: string, first: string) => {
    const names = new Set(animations.map((a) => a.name));
    if (!names.has(first)) return first;
    for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
};

/**
 * Adds an empty animation after the others: named, in the timeline, playing once over five
 * seconds at 30 frames a second.
 *
 * @param scene - The document and its ids.
 * @returns The scene and the new animation's id.
 */
const addAnimation = ({ doc, ids }: Scene) => {
    const animations = doc.animations ?? [];
    const animation: Animation = {
        name: freeName(animations, 'Animation', `Animation ${animations.length}`),
        controllable: true,
        duration: NEW_DURATION,
        loopMode: 'none',
        frameRate: DEFAULT_FRAME_RATE,
        tracks: []
    };
    const animationIds = makeAnimationIds(animation);
    return {
        scene: {
            doc: { ...doc, animations: [...animations, animation] },
            ids: { ...ids, animations: [...ids.animations, animationIds] }
        },
        id: animationIds.id
    };
};

/**
 * Adds an animation playing a splat's sequence through once and again, at the sequence's frame
 * rate, started with the experience as an imported sequence is; shown first when nothing else is.
 *
 * @param scene - The document and its ids.
 * @param splat - The splat element.
 * @param sequence - Its sequence's length and frame rate.
 * @param sequence.duration - Seconds.
 * @param sequence.frameRate - Frames a second.
 * @returns The scene.
 */
const addSequence = ({ doc, ids }: Scene, splat: number, sequence: { duration: number; frameRate: number }): Scene => {
    const animations = doc.animations ?? [];
    const { duration, frameRate: fps } = sequence;
    const animation: Animation = {
        name: freeName(animations, 'Sequence', 'Sequence'),
        controllable: true,
        duration,
        loopMode: 'repeat',
        frameRate: fps,
        tracks: [
            {
                target: { splat },
                duration,
                loopMode: 'repeat',
                interpolation: 'linear',
                keyframes: { times: [0, duration], values: { time: [0, duration] } }
            }
        ]
    };
    const index = animations.length;
    const start = { ...doc.start, animations: [...(doc.start?.animations ?? []), index] };
    return {
        doc: { ...doc, animations: [...animations, animation], start },
        ids: { ...ids, animations: [...ids.animations, makeAnimationIds(animation)] }
    };
};

/**
 * Duplicates an animation after the others, named after it. Nothing starts the copy.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @returns The scene and the copy's id.
 */
const duplicateAnimation = ({ doc, ids }: Scene, index: number) => {
    const animations = doc.animations!;
    const source = animations[index];
    const base = `${source.name ?? `Animation ${index}`} copy`;
    const copy: Animation = { ...source, name: freeName(animations, base, base) };
    const animationIds = makeAnimationIds(copy);
    return {
        scene: {
            doc: { ...doc, animations: [...animations, copy] },
            ids: { ...ids, animations: [...ids.animations, animationIds] }
        },
        id: animationIds.id
    };
};

/**
 * Moves an animation to another place in the list, which orders the viewer's timeline and picks
 * the one it shows first. The start's list and the actions playing or stopping animations follow.
 *
 * @param scene - The document and its ids.
 * @param from - The animation's index.
 * @param to - Its index after the move.
 * @returns The scene.
 */
const moveAnimation = ({ doc, ids }: Scene, from: number, to: number): Scene => {
    const count = doc.animations?.length ?? 0;
    if (from === to || from < 0 || to < 0 || from >= count || to >= count) return { doc, ids };
    const order = Array.from({ length: count }, (_, i) => i);
    order.splice(to, 0, ...order.splice(from, 1));
    // old index to new
    const map: number[] = [];
    order.forEach((old, i) => (map[old] = i));
    const animations = order.map((i) => doc.animations![i]);
    const next = rewrite({ ...doc, animations }, { animations: map });
    if (doc.start?.animations) next.start = { ...doc.start, animations: doc.start.animations.map((i) => map[i]) };
    return { doc: next, ids: { ...ids, animations: order.map((i) => ids.animations[i]) } };
};

/**
 * Deletes an animation. Later ones move up: the start's list, and the actions playing or stopping
 * animations, follow; actions on the deleted one go with it.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @returns The scene.
 */
const deleteAnimation = ({ doc, ids }: Scene, index: number): Scene => {
    const map = dropMap(doc.animations!.length, new Set([index]));
    const animations = doc.animations!.filter((_, i) => i !== index);
    const next = rewrite({ ...doc, animations }, { animations: map });
    if (!animations.length) delete next.animations;
    if (doc.start) {
        const start = { ...doc.start };
        const started = (start.animations ?? []).map((i) => map[i]).filter((i) => i >= 0);
        if (started.length) start.animations = started;
        else delete start.animations;
        next.start = start;
    }
    return { doc: next, ids: { ...ids, animations: ids.animations.filter((_, i) => i !== index) } };
};

// the frame a time falls on, for messages
const frameOf = (animation: Animation, time: number) => Math.round(time * frameRate(animation));

/**
 * Sets an animation's length. Tracks as long as it was follow it; refused when that would leave
 * their keys, or a marker, past the end.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param duration - Seconds.
 * @returns The scene, or why it can't be done.
 */
const setDuration = ({ doc, ids }: Scene, index: number, duration: number): Scene | string => {
    const animation = doc.animations![index];
    if (!(duration > 0)) return 'An animation needs a length';
    const linked = (track: Track | GeneratedTrack) => same(track.duration, animation.duration);
    const last = Math.max(
        0,
        ...animation.tracks.filter(linked).flatMap((t) => (isKeyed(t) ? t.keyframes.times : [])),
        ...(animation.markers ?? []).map((m) => m.time)
    );
    if (last > duration + EPSILON) return `There are keys up to frame ${frameOf(animation, last)}`;
    const animations = doc.animations!.slice();
    animations[index] = {
        ...animation,
        duration,
        tracks: animation.tracks.map((t) => (linked(t) ? { ...t, duration } : t))
    };
    return { doc: { ...doc, animations }, ids };
};

/**
 * Sets a track's own length, apart from its animation's; refused when keys would be past it.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param track - The track's index.
 * @param duration - Seconds.
 * @returns The scene, or why it can't be done.
 */
const setTrackDuration = ({ doc, ids }: Scene, index: number, track: number, duration: number): Scene | string => {
    const animation = doc.animations![index];
    const current = animation.tracks[track];
    if (!(duration > 0)) return 'A track needs a length';
    const last = isKeyed(current) ? Math.max(...current.keyframes.times) : 0;
    if (last > duration + EPSILON) return `The track has keys up to frame ${frameOf(animation, last)}`;
    const tracks = animation.tracks.slice();
    tracks[track] = { ...current, duration };
    const animations = doc.animations!.slice();
    animations[index] = { ...animation, tracks };
    return { doc: { ...doc, animations }, ids };
};

/** How long a camera path takes to go round in an animation that had nothing in it, seconds. */
const PATH_DURATION = 20;

/**
 * Whether a node rests inside the splats' bounds, world space, edges included: what an `auto`
 * camera path chooses by, as the viewer does.
 *
 * @param doc - The document.
 * @param node - The node.
 * @param bounds - The splats' bounds, or null before they're known (then outside).
 * @returns Whether it does.
 */
const restsInside = (doc: ExperienceSettingsV3, node: number, bounds: Readonly<SceneBounds> | null) => {
    if (!bounds || !doc.nodes[node]) return false;
    const p = worldMatrix(doc, node, parents(doc)).getTranslation(new Vec3());
    const { center, halfExtents } = bounds;
    return [p.x, p.y, p.z].every((v, i) => Math.abs(v - center[i]) <= halfExtents[i]);
};

/**
 * A generated track as the viewer plays it: keyed.
 *
 * @param doc - The document.
 * @param track - The generated track.
 * @param bounds - The splats' bounds, which `auto` chooses by; null before they're known.
 * @returns The keyed track, or null when its node places no camera.
 */
const madeTrack = (doc: ExperienceSettingsV3, track: GeneratedTrack, bounds: Readonly<SceneBounds> | null) =>
    generatedTrack(doc, track, () => restsInside(doc, track.target.node, bounds), carry(doc));

// carries a point between the spaces two nodes are placed in, as they rest, for a generated path
const carry = (doc: ExperienceSettingsV3) => (point: number[], from: number, to: number) =>
    carryBetween(doc, point, from, to);

/**
 * An animation as it plays: each generated track made, keyed.
 *
 * @param doc - The document.
 * @param animation - The animation.
 * @param bounds - The splats' bounds, which `auto` chooses by; null before they're known.
 * @returns The animation, every track keyed.
 */
const played = (
    doc: ExperienceSettingsV3,
    animation: Animation,
    bounds: Readonly<SceneBounds> | null
): PlayedAnimation => playedAnimation(doc, animation, (node) => restsInside(doc, node, bounds), carry(doc));

/**
 * Makes a camera one the visitor moves, or locks it, and fixes what else that needs, in one step:
 * a camera the visitor moves isn't animated, so the tracks moving it go; a locked one can't take
 * the view from another, so cameras handing over to it hand over to nothing, and it hands over to
 * the start camera where the visitor moves that, else the first camera the visitor moves.
 *
 * @param scene - The document and its ids.
 * @param camera - The camera's index.
 * @param on - Whether the visitor moves it.
 * @returns The scene, and what else changed, to say.
 */
const setUserControlled = (scene: Scene, camera: number, on: boolean): { scene: Scene; message?: string } => {
    const { doc, ids } = scene;
    const cameras = doc.elements?.camera ?? [];
    const cam = cameras[camera];
    if (!cam) return { scene };
    const name = cameraName(scene, camera);
    const nextCameras = cameras.slice();
    let animations = doc.animations;
    let animationIds = ids.animations;
    let annotationCamera = doc.annotationCamera;
    let annotations = doc.elements?.annotation;
    let message: string | undefined;
    if (on) {
        // the tracks moving its node, in every animation; the node it looks at may move, which
        // only turns where it rests
        const moves = (t: Animation['tracks'][number]) =>
            'node' in t.target &&
            t.target.node === cam.node &&
            writtenValues(t).some((n) => n === 'position' || n === 'rotation' || n === 'roll');
        const removed = (doc.animations ?? []).reduce((n, a) => n + a.tracks.filter(moves).length, 0);
        if (removed) {
            animations = doc.animations!.map((a) => ({ ...a, tracks: a.tracks.filter((t) => !moves(t)) }));
            animationIds = ids.animations.map((a, i) => ({
                ...a,
                tracks: a.tracks.filter((_, t) => !moves(doc.animations![i].tracks[t]))
            }));
            message = `Removed ${removed === 1 ? 'the track' : `${removed} tracks`} moving ${name}: a camera the visitor moves isn't animated`;
        }
        const rest = { ...cam };
        delete rest.controls;
        nextCameras[camera] = rest;
    } else {
        const handing = cameras.flatMap((c, i) => (c.controls?.takeover === camera ? [i] : []));
        handing.forEach((i) => {
            const controls = { ...nextCameras[i].controls };
            delete controls.takeover;
            nextCameras[i] = { ...nextCameras[i], controls };
        });
        if (handing.length) {
            const names = handing.map((i) => cameraName(scene, i)).join(', ');
            message = `${names} handed over to ${name}, which is locked now: ${handing.length === 1 ? 'it ignores' : 'they ignore'} input until given another camera`;
        }
        const free = cameras.flatMap((c, i) => (i !== camera && !isLocked(c) ? [i] : []));
        const start = doc.start?.camera;
        const takeover = start !== undefined && free.includes(start) ? start : free[0];
        nextCameras[camera] = { ...cam, controls: takeover === undefined ? { modes: [] } : { modes: [], takeover } };
        // a locked camera arrives at no annotation's view: annotations stop naming it
        const framed = annotations?.some((a) => a.camera === camera);
        if (annotationCamera === camera || framed) {
            if (annotationCamera === camera) annotationCamera = undefined;
            annotations = annotations?.map((a) => {
                if (a.camera !== camera) return a;
                const { camera: _camera, ...rest } = a;
                return rest;
            });
            const note = `Annotations aren't framed by ${name} any more: a locked camera can't arrive at their views`;
            message = message ? `${message}. ${note}` : note;
        }
    }
    const next: ExperienceSettingsV3 = {
        ...doc,
        ...(animations && { animations }),
        elements: { ...doc.elements, camera: nextCameras, ...(annotations && { annotation: annotations }) }
    };
    if (annotationCamera === undefined) delete next.annotationCamera;
    return { scene: { doc: next, ids: { ...ids, animations: animationIds } }, message };
};

/**
 * Takes a track out of an animation, with its keys.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param track - The track's index.
 * @returns The scene.
 */
const removeTrack = ({ doc, ids }: Scene, index: number, track: number): Scene => {
    const animations = doc.animations!.slice();
    animations[index] = { ...animations[index], tracks: animations[index].tracks.filter((_, t) => t !== track) };
    const idList = ids.animations.slice();
    idList[index] = { ...idList[index], tracks: idList[index].tracks.filter((_, t) => t !== track) };
    return { doc: { ...doc, animations }, ids: { ...ids, animations: idList } };
};

/**
 * Gives an animation a camera path the viewer generates, or changes its path or camera. Refused on
 * a camera the visitor moves, which isn't animated, on one whose node looks at no node (the path
 * turns about it), and while the animation keys where the camera is, which the path writes; the
 * node it looks at may be keyed, the path following it. Other cameras' paths and keys stay. An animation with nothing in it yet takes
 * the path's length, 20 seconds, and loops.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param camera - The camera it moves.
 * @param path - The path.
 * @returns The scene, or why it can't be done.
 */
const setCameraPath = (
    scene: Scene,
    index: number,
    camera: number,
    path: GeneratedTrack['generate']
): Scene | string => {
    const animation = scene.doc.animations?.[index];
    const cameras = scene.doc.elements?.camera ?? [];
    if (!animation || !cameras[camera]) return scene;
    if (!isLocked(cameras[camera])) return userControlled(scene, camera);
    const next = scene;
    const node = cameras[camera].node;
    const looked = scene.doc.nodes[node]?.lookAt?.node;
    if (looked === undefined) return `${cameraName(scene, camera)} looks at no node: a path turns about one`;
    // its own path, which this one replaces
    const at = animation.tracks.findIndex((t) => !isKeyed(t) && t.target.node === node);
    const placed = animation.tracks.some(
        (t) =>
            isKeyed(t) &&
            'node' in t.target &&
            t.target.node === node &&
            writtenValues(t).includes('position')
    );
    if (placed) {
        return `${cameraName(scene, camera)} is keyed in this animation: a path takes the place of those keys`;
    }
    const fresh = animation.tracks.length === 0;
    const duration = fresh ? PATH_DURATION : animation.duration;
    const track: GeneratedTrack = {
        target: { node },
        generate: path,
        duration: at >= 0 ? animation.tracks[at].duration : duration,
        loopMode: at >= 0 ? animation.tracks[at].loopMode : 'repeat'
    };
    const tracks = at >= 0 ? animation.tracks.map((t, i) => (i === at ? track : t)) : [...animation.tracks, track];
    const animations = next.doc.animations!.slice();
    animations[index] = { ...animation, ...(fresh && { duration, loopMode: 'repeat' as const }), tracks };
    const idList = next.ids.animations.slice();
    if (at < 0) idList[index] = { ...idList[index], tracks: [...idList[index].tracks, { id: newId(), keys: [] }] };
    return { doc: { ...next.doc, animations }, ids: { ...next.ids, animations: idList } };
};

/**
 * Turns a generated camera path into keys, as the viewer makes it, to edit them: a position track
 * on the camera's node, in place of the path.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param track - The generated track's index.
 * @param bounds - The splats' bounds, which an `auto` path chooses by; null before they're known.
 * @returns The scene.
 */
const keyCameraPath = (
    { doc, ids }: Scene,
    index: number,
    track: number,
    bounds: Readonly<SceneBounds> | null
): Scene => {
    const animation = doc.animations?.[index];
    const generated = animation?.tracks[track];
    if (!animation || !generated || isKeyed(generated)) return { doc, ids };
    const made = madeTrack(doc, generated, bounds);
    if (!made) return { doc, ids };
    const animations = doc.animations!.slice();
    const tracks = animation.tracks.map((t, i) => (i === track ? made : t));
    animations[index] = { ...animation, tracks };
    const idList = ids.animations.slice();
    const trackIds = idList[index].tracks.map((entry, i) =>
        i === track ? { id: entry.id, keys: made.keyframes.times.map(newId) } : entry
    );
    idList[index] = { ...idList[index], tracks: trackIds };
    return { doc: { ...doc, animations }, ids: { ...ids, animations: idList } };
};

/**
 * Adds the idle animation a new experience starts with, as every v2 scene without an animation of
 * its own had: an automatic path, on a camera (the locked one handing over to it), started with
 * the experience and shown first in the timeline.
 *
 * @param scene - The document and its ids.
 * @param camera - The camera.
 * @returns The scene.
 */
const addIdle = (scene: Scene, camera: number): Scene => {
    const added = addAnimation(scene).scene;
    const index = added.doc.animations!.length - 1;
    const animations = added.doc.animations!.slice();
    animations[index] = { ...animations[index], name: freeName(scene.doc.animations ?? [], 'Idle', 'Idle') };
    const tour = addTourCamera({ ...added, doc: { ...added.doc, animations } }, camera);
    const made = setCameraPath(tour.scene, index, tour.camera, 'auto');
    if (typeof made === 'string') return scene;
    // it opens the experience on the camera it moves
    return { ...made, doc: setStarted(made.doc, index, true) };
};

export type { KeyClip, KeyEdit };
export {
    addAnimation,
    addIdle,
    addSequence,
    keyFade,
    keyPose,
    keyRoll,
    keySound,
    keyTransform,
    keyVisible,
    unkey,
    valueKeyState,
    deleteAnimation,
    moveAnimation,
    duplicateAnimation,
    setDuration,
    setTrackDuration,
    setUserControlled,
    removeTrack,
    constrainMove,
    copyKeys,
    cutAt,
    DEFAULT_FRAME_RATE,
    deleteKeys,
    duplicateKeys,
    EPSILON,
    frameRate,
    keyCameraPath,
    madeTrack,
    moveKeys,
    played,
    restsInside,
    setCameraPath,
    pasteKeys,
    removeCut
};
