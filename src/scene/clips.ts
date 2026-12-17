// A splat's sequence on the timeline: its linear `time` track shown as clips, each a stretch of the
// track's clock playing a stretch of the sequence, from one key to the next. Where clips touch, the
// join is a cut (one key where the sequence carries on); a gap holds the frame the clip before it
// ended on, and the track's ends hold its first and last. A clip's speed is the sequence's seconds
// over the clock's, negative when it plays backwards. Clips are edited as a list and written back
// as the keys that play them; a cut through one is anim-ops' cutAt.

import { isKeyed } from '@playcanvas/supersplat-viewer/settings';
import type { Track } from '@playcanvas/supersplat-viewer/settings';

import { EPSILON, frameRate } from './anim-ops';
import { newId } from './ops';
import type { Scene } from './ops';

/** From `start` to `end` on the track's clock, the sequence from `from` to `to` (seconds). */
type Clip = { start: number; end: number; from: number; to: number };

/**
 * An edit of a clip: its body moved to start at `time`, or an edge moved to `time`. An edge trims,
 * keeping the speed and moving where in the sequence the clip starts or ends; with `stretch` it
 * keeps those and changes the speed.
 */
type ClipEdit = { edge: 'move' | 'start' | 'end'; stretch: boolean; time: number };

/** What bounds an edit: the track's length, the sequence's (null before it loads), the frame rate. */
type ClipLimits = { duration: number; source: number | null; fps: number };

const same = (a: number, b: number) => Math.abs(a - b) < EPSILON;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * A track's clips, for a splat's linear track writing only `time`; null for any other track,
 * which the timeline shows as keys.
 *
 * @param track - The track.
 * @returns Its clips in time order, or null.
 */
const trackClips = (track: Track): Clip[] | null => {
    const names = Object.keys(track.keyframes.values);
    if (!('splat' in track.target) || track.interpolation !== 'linear' || names.join() !== 'time') return null;
    const { times, values } = track.keyframes;
    const clips: Clip[] = [];
    for (let k = 0; k + 1 < times.length; k++) {
        // a cut, or a hold, which is a gap
        if (same(times[k], times[k + 1]) || same(values.time[k], values.time[k + 1])) continue;
        clips.push({ start: times[k], end: times[k + 1], from: values.time[k], to: values.time[k + 1] });
    }
    return clips;
};

/**
 * Where a track's clips come round again on a longer clock, as its keys do: in each pass after the
 * first, mirrored (and so played the other way) in a bouncing track's odd passes, cut off at the
 * clock's end.
 *
 * @param track - The track.
 * @param clips - Its clips.
 * @param clock - Its animation's duration.
 * @returns The repeated clips.
 */
const clipRepeats = (track: Track, clips: readonly Clip[], clock: number): Clip[] => {
    const { duration, loopMode } = track;
    if (loopMode === 'none' || duration <= 0 || duration >= clock) return [];
    const repeated: Clip[] = [];
    for (let pass = 1; pass * duration < clock; pass++) {
        const offset = pass * duration;
        const mirror = loopMode === 'pingpong' && pass % 2 === 1;
        for (const clip of clips) {
            const start = offset + (mirror ? duration - clip.end : clip.start);
            const end = offset + (mirror ? duration - clip.start : clip.end);
            if (start >= clock - EPSILON) continue;
            const [from, to] = mirror ? [clip.to, clip.from] : [clip.from, clip.to];
            // cut off at the clock's end, at the same speed
            const cut = Math.min(clock, end);
            repeated.push({ start, end: cut, from, to: from + ((to - from) * (cut - start)) / (end - start) });
        }
    }
    return repeated;
};

/** A clip's id: its track's and its place on it. */
const clipId = (track: string, n: number) => `clip:${track}:${n}`;

// a clip's track and place from its id
const parseClipId = (id: string) => {
    const match = /^clip:(.+):(\d+)$/.exec(id);
    return match ? { track: match[1], n: Number(match[2]) } : null;
};

/** A clip's speed: the sequence's seconds over the clock's, negative backwards. */
const clipSpeed = (clip: Clip) => (clip.to - clip.from) / (clip.end - clip.start);

// the times at which a clip's line through (time, value) at a speed is within the sequence
const withinSource = (time: number, value: number, speed: number, source: number | null): [number, number] => {
    const at = (v: number) => time + (v - value) / speed;
    if (source === null) return speed > 0 ? [at(0), Infinity] : [-Infinity, at(0)];
    const [a, b] = [at(0), at(source)];
    return [Math.min(a, b), Math.max(a, b)];
};

/**
 * Where an edit may take a clip: kept clear of its neighbours and within the track, a frame long
 * at least, and trimmed within the sequence, on frames.
 *
 * @param clips - The track's clips.
 * @param n - The clip.
 * @param edit - The edit.
 * @param limits - The track's and sequence's lengths and the frame rate.
 * @returns The clip as edited, or null where it can't go.
 */
const constrainClip = (clips: readonly Clip[], n: number, edit: ClipEdit, limits: ClipLimits): Clip | null => {
    const clip = clips[n];
    if (!clip) return null;
    const frame = 1 / limits.fps;
    const ceil = (t: number) => Math.ceil(t * limits.fps - EPSILON) / limits.fps;
    const floor = (t: number) => Math.floor(t * limits.fps + EPSILON) / limits.fps;
    const lo = n > 0 ? clips[n - 1].end : 0;
    const hi = n + 1 < clips.length ? clips[n + 1].start : limits.duration;
    if (edit.edge === 'move') {
        const length = clip.end - clip.start;
        const start = clamp(edit.time, lo, hi - length);
        return { ...clip, start, end: start + length };
    }
    const speed = clipSpeed(clip);
    const [first, last] = edit.stretch ? [-Infinity, Infinity] : withinSource(clip.start, clip.from, speed, limits.source);
    const [min, max] =
        edit.edge === 'start'
            ? [Math.max(lo, ceil(first)), Math.min(clip.end - frame, floor(last))]
            : [Math.max(clip.start + frame, ceil(first)), Math.min(hi, floor(last))];
    if (max < min - EPSILON) return null;
    const time = clamp(edit.time, min, max);
    if (edit.edge === 'start') {
        return edit.stretch ? { ...clip, start: time } : { ...clip, start: time, from: clip.from + (time - clip.start) * speed };
    }
    return edit.stretch ? { ...clip, end: time } : { ...clip, end: time, to: clip.to + (time - clip.end) * speed };
};

// The keys that play clips: each clip's two, a hold across a gap, and one key, not a cut, where
// the sequence carries on from one clip into the next
const clipKeys = (clips: readonly Clip[]) => {
    const times: number[] = [];
    const values: number[] = [];
    const key = (time: number, value: number) => {
        times.push(time);
        values.push(value);
    };
    for (const clip of clips) {
        if (times.length) {
            const held = values[values.length - 1];
            if (clip.start > times[times.length - 1] + EPSILON) key(clip.start, held);
            if (!same(held, clip.from)) key(clip.start, clip.from);
        } else {
            key(clip.start, clip.from);
        }
        key(clip.end, clip.to);
    }
    return { times, values };
};

// A track's clips written back as its keys; a track left with none goes
const writeClips = ({ doc, ids }: Scene, index: number, t: number, clips: readonly Clip[]): Scene => {
    const animation = doc.animations![index];
    const tracks = animation.tracks.slice();
    const animationIds = ids.animations[index];
    const trackIds = animationIds.tracks.slice();
    const { times, values } = clipKeys(clips);
    if (times.length) {
        tracks[t] = { ...tracks[t], keyframes: { times, values: { time: values } } };
        trackIds[t] = { id: trackIds[t].id, keys: times.map(() => newId()) };
    } else {
        tracks.splice(t, 1);
        trackIds.splice(t, 1);
    }
    const animations = doc.animations!.slice();
    animations[index] = { ...animation, tracks };
    const idList = ids.animations.slice();
    idList[index] = { ...animationIds, tracks: trackIds };
    return { doc: { ...doc, animations }, ids: { ...ids, animations: idList } };
};

// a clip's track by index, its clips and its place, from the clip's id
const findClip = (scene: Scene, index: number, id: string) => {
    const parsed = parseClipId(id);
    const t = parsed ? scene.ids.animations[index].tracks.findIndex((track) => track.id === parsed.track) : -1;
    const track = t >= 0 ? scene.doc.animations![index].tracks[t] : undefined;
    const clips = track && isKeyed(track) ? trackClips(track) : null;
    return parsed && clips?.[parsed.n] ? { t, clips, n: parsed.n } : null;
};

// a clip as an edit would leave it, found by its id
const landing = (scene: Scene, index: number, id: string, edit: ClipEdit, source: number | null) => {
    const found = findClip(scene, index, id);
    if (!found) return null;
    const animation = scene.doc.animations![index];
    const limits = { duration: animation.tracks[found.t].duration, source, fps: frameRate(animation) };
    const clip = constrainClip(found.clips, found.n, edit, limits);
    return clip && { ...found, clip };
};

/**
 * Where an edit may take a clip, as {@link constrainClip}, found by its id.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param id - The clip.
 * @param edit - The edit.
 * @param source - The sequence's length, null before it loads.
 * @returns The clip as edited, or null where it can't go.
 */
const clipLanding = (scene: Scene, index: number, id: string, edit: ClipEdit, source: number | null) =>
    landing(scene, index, id, edit, source)?.clip ?? null;

/**
 * Moves, trims or stretches a clip, as far as it may go.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param id - The clip.
 * @param edit - The edit.
 * @param source - The sequence's length, null before it loads.
 * @returns The scene, or why the clip can't go there.
 */
const editClip = (scene: Scene, index: number, id: string, edit: ClipEdit, source: number | null): Scene | string => {
    const landed = landing(scene, index, id, edit, source);
    if (!landed) return 'The clip can’t go there';
    return writeClips(scene, index, landed.t, landed.clips.map((clip, n) => (n === landed.n ? landed.clip : clip)));
};

/**
 * Plays a clip backwards, over the same stretch of the sequence.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param id - The clip.
 * @returns The scene.
 */
const reverseClip = (scene: Scene, index: number, id: string): Scene => {
    const found = findClip(scene, index, id);
    if (!found) return scene;
    const clips = found.clips.map((clip, n) => (n === found.n ? { ...clip, from: clip.to, to: clip.from } : clip));
    return writeClips(scene, index, found.t, clips);
};

/**
 * Deletes clips, leaving gaps that hold the frame before them. A track left with none goes.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param ids - The clips.
 * @returns The scene.
 */
const deleteClips = (scene: Scene, index: number, ids: readonly string[]): Scene => {
    const byTrack = new Map<string, Set<number>>();
    for (const id of ids) {
        const parsed = parseClipId(id);
        if (parsed) byTrack.set(parsed.track, (byTrack.get(parsed.track) ?? new Set()).add(parsed.n));
    }
    let next = scene;
    for (const [track, gone] of byTrack) {
        const t = next.ids.animations[index].tracks.findIndex((tr) => tr.id === track);
        const own = t >= 0 ? next.doc.animations![index].tracks[t] : undefined;
        const clips = own && isKeyed(own) ? trackClips(own) : null;
        if (clips) next = writeClips(next, index, t, clips.filter((_, n) => !gone.has(n)));
    }
    return next;
};

/** A splat's sequence: its length in seconds and its frame rate. */
type Sequence = { duration: number; frameRate: number };

/**
 * Where a splat's whole sequence dropped at a time would land: in the animation's track of that
 * splat's clips, or a new one as long as the animation, starting at the time (on a frame), cut
 * off at the next clip or the track's end. It plays at its own speed and ends on its last frame,
 * which holds after it.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param splat - The splat element.
 * @param time - Seconds: where it starts.
 * @param sequence - The splat's sequence.
 * @returns The track (null for a new one) and the clip, or null where there's no room, or the
 * splat's sequence is animated by a track that isn't clips.
 */
const sequenceLanding = (scene: Scene, index: number, splat: number, time: number, sequence: Sequence) => {
    const animation = scene.doc.animations![index];
    const fps = frameRate(animation);
    const frame = 1 / fps;
    const t = animation.tracks.findIndex(
        (track) => isKeyed(track) && 'splat' in track.target && track.target.splat === splat && 'time' in track.keyframes.values
    );
    const found = animation.tracks[t];
    const clips = found && isKeyed(found) ? trackClips(found) : [];
    if (!clips) return null;
    const limit = t >= 0 ? animation.tracks[t].duration : animation.duration;
    const start = clamp(Math.round(time * fps) / fps, 0, limit);
    if (clips.some((c) => start > c.start - EPSILON && start < c.end - EPSILON)) return null;
    const next = clips.find((c) => c.start >= start - EPSILON)?.start ?? limit;
    // the last frame starts a frame before the sequence's end
    const length = sequence.duration - 1 / sequence.frameRate;
    const end = Math.min(start + length, next);
    if (end - start < frame - EPSILON) return null;
    return { track: t >= 0 ? t : null, clips, clip: { start, end, from: 0, to: end - start } };
};

/**
 * Drops a splat's whole sequence into an animation as a clip, where {@link sequenceLanding} puts
 * it.
 *
 * @param scene - The document and its ids.
 * @param index - The animation.
 * @param splat - The splat element.
 * @param time - Seconds: where it starts.
 * @param sequence - The splat's sequence.
 * @returns The scene and the new clip's id, or why it can't go there.
 */
const addSequenceClip = (scene: Scene, index: number, splat: number, time: number, sequence: Sequence) => {
    const landing = sequenceLanding(scene, index, splat, time, sequence);
    if (!landing) return 'There’s no room for the sequence there';
    const { doc, ids } = scene;
    const animation = doc.animations![index];
    let t = landing.track;
    let next = scene;
    if (t === null) {
        t = animation.tracks.length;
        const track: Track = {
            target: { splat },
            duration: animation.duration,
            loopMode: 'none',
            interpolation: 'linear',
            keyframes: { times: [], values: { time: [] } }
        };
        const animations = doc.animations!.slice();
        animations[index] = { ...animation, tracks: [...animation.tracks, track] };
        const idList = ids.animations.slice();
        idList[index] = { ...idList[index], tracks: [...idList[index].tracks, { id: newId(), keys: [] }] };
        next = { doc: { ...doc, animations }, ids: { ...ids, animations: idList } };
    }
    const clips = [...landing.clips, landing.clip].sort((a, b) => a.start - b.start);
    next = writeClips(next, index, t, clips);
    return { scene: next, clip: clipId(next.ids.animations[index].tracks[t].id, clips.indexOf(landing.clip)) };
};

export type { Clip, ClipEdit, ClipLimits, Sequence };
export {
    addSequenceClip,
    clipId,
    clipLanding,
    clipRepeats,
    clipSpeed,
    constrainClip,
    deleteClips,
    editClip,
    reverseClip,
    sequenceLanding,
    trackClips
};
