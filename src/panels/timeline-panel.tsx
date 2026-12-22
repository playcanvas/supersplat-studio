import { loopTime } from '@playcanvas/supersplat-viewer/authoring';
import type { SplatSequence } from '@playcanvas/supersplat-viewer/authoring';
import { isKeyed, isLocked } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, SceneBounds, TrackTarget } from '@playcanvas/supersplat-viewer/settings';
import { useEffect, useMemo, useState } from 'react';

import type { Keying } from '../app/use-keying';
import type { Editor, EditorTarget } from '../editor/editor';
import {
    addAnimation,
    constrainMove,
    copyKeys,
    cutAt,
    DEFAULT_FRAME_RATE,
    deleteAnimation,
    deleteKeys,
    duplicateAnimation,
    duplicateKeys,
    EPSILON,
    frameRate,
    keyPose,
    keyTransform,
    moveKeys,
    pasteKeys,
    played,
    setCameraPath,
    removeCut,
    removeTrack
} from '../scene/anim-ops';
import type { KeyClip, KeyEdit } from '../scene/anim-ops';
import { cameraPoses, groupTracks, nodeTransforms, PATH_NAMES, posedCamera, repeats, trackLabel } from '../scene/animation';
import { cameraPose, poseSpace } from '../scene/camera-pose';
import {
    addSequenceClip,
    clipId,
    clipLanding,
    clipRepeats,
    clipSpeed,
    deleteClips,
    editClip,
    reverseClip,
    sequenceLanding,
    trackClips
} from '../scene/clips';
import type { Clip, Sequence } from '../scene/clips';
import { elementLabel } from '../scene/names';
import type { Scene, Selection } from '../scene/ops';
import {
    Button,
    ContextMenu,
    fitView,
    KeyLanes,
    MenuButton,
    Playhead,
    SelectInput,
    tickSteps,
    TimelineView,
    TimeRuler,
    TrackList,
    Transport,
    TransportButton,
    useTimelineShortcuts
} from '../ui-kit';
import type {
    ContextMenuItem,
    LanesMenuTarget,
    LaneRange,
    StepUnit,
    TimelineClip,
    TimelineKey,
    TimeView,
    TrackRow
} from '../ui-kit';

import { KIND_ICONS } from './outliner';

// The timeline: one animation at a time, picked in its header, its tracks grouped by what they
// animate under a row for the animation itself, its keys on lanes under a ruler in frames at the
// animation's frame rate. Its rows select as the Scene Manager does: the animation, an object, or
// one track, which the Inspector shows; Only show selected narrows it to the selection. Studio's
// own clock plays it. The viewer shows its values at the playhead (splat weights and sequence
// frames, the sky, the fog); the cameras it moves follow in the viewport, and the view can look
// through the one it poses. A camera path the viewer makes is a bar; a camera's row adds one.
// Keys move, copy, paste, duplicate and delete, and tracks cut at the playhead (scene/anim-ops).
// A splat's sequence shows as clips, moved, trimmed, stretched, reversed and cut (scene/clips);
// a splat sequence dragged from the Scene Manager drops in as a clip where it's let go.

const SETTINGS: Record<string, { label: string; icon: string }> = {
    'background.skybox': { label: 'Sky', icon: 'sky' },
    'rendering.fog': { label: 'Fog', icon: 'fog' }
};

const LOOP_WORDS = { none: 'plays once', repeat: 'loops', pingpong: 'ping-pongs' } as const;

const CLIP_TITLE = 'Drag to move it; drag an edge to trim it, with Shift to change its speed';

// what a clip plays: the sequence's frames (its seconds before it loads), and its speed when not 1
const clipLabel = (clip: Clip, sequence: SplatSequence | null) => {
    const range = sequence
        ? `Frames ${Math.round(clip.from * sequence.frameRate)}–${Math.round(clip.to * sequence.frameRate)}`
        : `${+clip.from.toFixed(2)}–${+clip.to.toFixed(2)} s`;
    const speed = Math.abs(clipSpeed(clip));
    return Math.abs(speed - 1) < 1e-3 ? range : `${range}, ${+speed.toFixed(2)}×`;
};

// what a group of tracks animates, named as the outliner names it
const groupLabel = (doc: ExperienceSettingsV3, target: TrackTarget) => {
    if ('setting' in target) return SETTINGS[target.setting]?.label ?? target.setting;
    if ('node' in target) return doc.nodes[target.node]?.name ?? `Node ${target.node}`;
    const [type, index] = Object.entries(target)[0] as [string, number];
    return elementLabel(doc, type, index);
};

const groupIcon = (target: TrackTarget) =>
    'setting' in target ? (SETTINGS[target.setting]?.icon ?? 'colors') : KIND_ICONS[Object.keys(target)[0]];

// the node a group's target is on: a camera's, a splat's, an effect's volume's; -1 for a setting
const groupNode = (doc: ExperienceSettingsV3, target: TrackTarget): number => {
    if ('setting' in target) return -1;
    if ('node' in target) return target.node;
    const [type, index] = Object.entries(target)[0] as [string, number];
    const elements = doc.elements as Record<string, { node?: number; volume?: number }[]> | undefined;
    if (type === 'effect') return doc.elements?.volume?.[elements?.effect?.[index]?.volume ?? -1]?.node ?? -1;
    return elements?.[type]?.[index]?.node ?? -1;
};

// what selecting a group selects: its node, or the element on none (a non-spatial sound, an effect)
const groupSelection = (scene: Scene, target: TrackTarget): Selection => {
    const node = groupNode(scene.doc, target);
    if (node >= 0 && !('effect' in target)) return { kind: 'node', id: scene.ids.nodes[node] };
    if ('setting' in target || 'node' in target) return { kind: 'scene' };
    const [type, index] = Object.entries(target)[0] as [string, number];
    return { kind: 'element', type, id: scene.ids.elements[type]?.[index] ?? '' };
};

type TimelinePanelProps = {
    scene: Scene;
    editor: Editor | null;
    /** An edit: the new scene, one undo step, or why it can't be done; and what to select after it. */
    onChange: (result: Scene | string, select?: Selection) => void;
    onAnimationChange: (id: string) => void;
    /** The selection, resolved, which the rows show and set. */
    selection: Selection;
    /** The node the selection is on (a camera's, a splat's, a track's), if any. */
    selectedNode: number | undefined;
    onSelect: (selection: Selection) => void;
    /** The playhead, the animation shown, a camera change not keyed yet, and auto-key. */
    keying: Keying;
    /** What the scene's selection keys: a camera, or a node (a splat's, say); null for neither. */
    keyTarget: EditorTarget | null;
    /** Each splat's animated sequence, by index, once loaded. */
    sequences: readonly (SplatSequence | null)[];
    /** A splat sequence being dragged from the Scene Manager, which drops in as a clip. */
    incoming: { splat: number; sequence: Sequence; label: string } | null;
    /** The splats' bounds, which a generated path set to auto chooses by; null before they're known. */
    bounds: Readonly<SceneBounds> | null;
};

/**
 * The timeline panel, docked under the workspace.
 *
 * @param props - The scene, the editor that previews it, where its edits go, and the keying state.
 * @returns The panel.
 */
const TimelinePanel = ({
    scene,
    editor,
    onChange,
    onAnimationChange,
    selection: sceneSelection,
    selectedNode,
    onSelect,
    keying,
    keyTarget,
    sequences,
    incoming,
    bounds
}: TimelinePanelProps) => {
    const { doc } = scene;
    const animations = doc.animations ?? [];
    const { index, time, pending } = keying;
    const animation = animations[index];
    const animationId = scene.ids.animations[index]?.id;
    const duration = animation?.duration ?? 0;
    const [playing, setPlaying] = useState(false);
    const [view, setView] = useState<TimeView>(() => fitView(0, animation?.duration ?? 5));
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
    // Only show selected: the rows narrowed to what's selected
    const [only, setOnly] = useState(false);
    const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
    const [through, setThrough] = useState(false);
    const [clipboard, setClipboard] = useState<KeyClip | null>(null);
    // as it plays: a generated path's tracks made, which preview and the camera looked through follow
    const moving = useMemo(() => animation && played(doc, animation, bounds), [doc, animation, bounds]);
    const posed = moving ? posedCamera(doc, moving) : null;
    // the camera looked through, and keyed from the view: the one selected, or else one the
    // animation moves
    const camera = keyTarget?.kind === 'camera' ? keyTarget.index : posed;
    const fps = animation ? frameRate(animation) : DEFAULT_FRAME_RATE;
    const frames = (t: number) => String(Math.round(t * fps));
    const snap = (t: number) => Math.round(t * fps) / fps;

    // another animation starts from its beginning, fitted, with nothing selected
    const [showing, setShowing] = useState(animationId);
    if (showing !== animationId) {
        setShowing(animationId);
        setPlaying(false);
        setSelection(new Set());
        setView(fitView(0, animation?.duration ?? 5));
    }
    useEffect(() => time.set(0), [animationId, time]);

    const create = () => {
        const added = addAnimation(scene);
        onChange(added.scene, { kind: 'animation', id: added.id });
    };

    // Studio's clock, while playing, through the animation's loop mode
    useEffect(() => {
        if (!playing || !animation) return;
        const { duration: length, loopMode } = animation;
        let elapsed = time.get();
        let last = performance.now();
        let id = requestAnimationFrame(function tick(now) {
            elapsed += (now - last) / 1000;
            last = now;
            if (loopMode === 'none' && elapsed >= length) {
                time.set(length);
                setPlaying(false);
                return;
            }
            time.set(loopTime(elapsed, length, loopMode));
            id = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(id);
    }, [playing, animation, time]);

    // the animation's values at the playhead: the viewer shows them, the cameras and nodes it
    // moves follow (one changed and not keyed at its change, until the playhead moves), and the
    // view through the posed camera
    useEffect(() => {
        if (!editor || !moving) return;
        const apply = (t: number, changed: typeof pending) => {
            const poses = cameraPoses(doc, moving, t);
            const nodes = nodeTransforms(doc, moving, t);
            if (changed?.kind === 'camera') poses.set(changed.index, changed.pose);
            if (changed?.kind === 'node') nodes.set(changed.index, changed.transform);
            editor.setPreview({ animation: index, time: t, poses, nodes, through: through ? camera : null });
            const pose = camera !== null ? poses.get(camera) : undefined;
            // a camera the animation doesn't move is looked through at its own pose
            if (through && camera !== null) editor.lookThrough(camera, pose);
            else editor.stopLookingThrough();
        };
        apply(time.get(), pending);
        const off = time.subscribe((t) => apply(t, null));
        return () => {
            off();
            editor.setPreview(null);
        };
    }, [editor, doc, moving, index, camera, through, time, pending]);

    // the rows, keys, clips and ranges: the animation's row, then a group per target, its tracks
    // under it while it's open; narrowed to the selection's node with Only show selected. The
    // selection's node gets a group even with no tracks, saying how it would get some
    const animationIds = scene.ids.animations[index];
    const { rows, keys, clips, sources, ranges, keyTimes, rowTracks, rowSelections, incomingRow } = useMemo(() => {
        const rows: TrackRow[] = [];
        const keys: TimelineKey[] = [];
        const clips: TimelineClip[] = [];
        // each clip's sequence length, null before it loads
        const sources = new Map<string, number | null>();
        const ranges: LaneRange[] = [];
        const keyTimes = new Set<number>();
        // each row's tracks, by index: the animation's all, a group's, or a track's own
        const rowTracks = new Map<string, number[]>();
        // what selecting each row selects
        const rowSelections = new Map<string, Selection>();
        if (!animation) {
            return { rows, keys, clips, sources, ranges, keyTimes: [], rowTracks, rowSelections, incomingRow: null };
        }
        rows.push({ key: 'animation', depth: 0, label: animation.name ?? `Animation ${index}`, icon: 'play', kind: 'animation' });
        rowTracks.set('animation', animation.tracks.map((_, t) => t));
        rowSelections.set('animation', { kind: 'animation', id: animationIds.id });
        // every key at each time, for the animation row's summary
        const everything = new Map<number, string[]>();
        // a dragged sequence lands on its splat's sequence track, open for it, or on a row of its own
        const incomingTrack = incoming
            ? animation.tracks.findIndex(
                  (tr) => isKeyed(tr) && 'splat' in tr.target && tr.target.splat === incoming.splat && 'time' in tr.keyframes.values
              )
            : -1;
        let incomingRow: string | null = null;
        const groups = groupTracks(animation, doc).filter(
            (group) =>
                !only || group.tracks.includes(incomingTrack) || (selectedNode !== undefined && groupNode(doc, group.target) === selectedNode)
        );
        for (const group of groups) {
            rowTracks.set(group.key, group.tracks);
            rowSelections.set(group.key, groupSelection(scene, group.target));
            const open = !closed.has(group.key) || group.tracks.includes(incomingTrack);
            rows.push({
                key: group.key,
                depth: 0,
                label: groupLabel(doc, group.target),
                icon: groupIcon(group.target),
                kind: 'group',
                branch: true,
                open
            });
            const members = new Map<number, string[]>();
            for (const ti of group.tracks) {
                const track = animation.tracks[ti];
                const { id: trackId, keys: keyIds } = animationIds.tracks[ti];
                const row = `track:${trackId}`;
                rowTracks.set(row, [ti]);
                rowSelections.set(row, { kind: 'track', animation: animationIds.id, id: trackId });
                if (ti === incomingTrack) incomingRow = row;
                if (open) rows.push({ key: row, depth: 1, label: trackLabel(track), kind: 'track' });
                if (track.duration < duration - EPSILON) ranges.push({ row, start: 0, end: track.duration });
                // a generated camera path is a bar the length of its track: the viewer makes its keys
                if (!isKeyed(track)) {
                    clips.push({
                        id: `${row}~path`,
                        row,
                        start: 0,
                        end: Math.min(track.duration, duration),
                        label: PATH_NAMES[track.generate],
                        title: 'The viewer makes this path: select the track to choose it, or turn it into keys',
                        locked: true,
                        kind: 'path'
                    });
                    continue;
                }
                const { times } = track.keyframes;
                // a sequence's clips stand for its keys on its row, the repeats of a shorter track locked
                const trackClipList = trackClips(track);
                if (trackClipList) {
                    const sequence = 'splat' in track.target ? (sequences[track.target.splat] ?? null) : null;
                    const clip = (c: Clip, id: string, locked?: boolean): TimelineClip => ({
                        id,
                        row,
                        start: c.start,
                        end: c.end,
                        label: clipLabel(c, sequence),
                        title: locked ? undefined : CLIP_TITLE,
                        reversed: c.to < c.from,
                        locked
                    });
                    trackClipList.forEach((c, n) => {
                        clips.push(clip(c, clipId(trackId, n)));
                        sources.set(clipId(trackId, n), sequence?.duration ?? null);
                    });
                    clipRepeats(track, trackClipList, duration).forEach((c, r) => clips.push(clip(c, `${row}~${r}`, true)));
                }
                const shown: number[] = [];
                times.forEach((t, k) => {
                    const id = keyIds[k];
                    const cutOut = k + 1 < times.length && Math.abs(times[k + 1] - t) < EPSILON;
                    const cutIn = k > 0 && Math.abs(times[k - 1] - t) < EPSILON;
                    if (!trackClipList) keys.push({ id, row, time: t, shape: cutOut ? 'cut-out' : cutIn ? 'cut-in' : undefined });
                    shown.push(t);
                    keyTimes.add(t);
                    const at = [...members.keys()].find((m) => Math.abs(m - t) < EPSILON) ?? t;
                    members.set(at, [...(members.get(at) ?? []), id]);
                });
                // a shorter track's repeats, locked, where no key already is
                if (!trackClipList) repeats(track, duration).forEach((t, r) => {
                    if (shown.some((s) => Math.abs(s - t) < EPSILON)) return;
                    shown.push(t);
                    keys.push({ id: `${row}~${r}`, row, time: t, locked: true });
                });
            }
            for (const [t, ids] of members) {
                keys.push({ id: `${group.key}@${t}`, row: group.key, time: t, shape: 'summary', members: ids });
                const at = [...everything.keys()].find((m) => Math.abs(m - t) < EPSILON) ?? t;
                everything.set(at, [...(everything.get(at) ?? []), ...ids]);
            }
        }
        for (const [t, ids] of everything) {
            keys.push({ id: `animation@${t}`, row: 'animation', time: t, shape: 'summary', members: ids });
        }
        // the selection's node, which the animation doesn't touch yet: a group saying how it would
        if (selectedNode !== undefined && !groups.some((group) => groupNode(doc, group.target) === selectedNode)) {
            const cameras = doc.elements?.camera ?? [];
            const camera = cameras.findIndex((c) => c.node === selectedNode);
            const target: TrackTarget = camera >= 0 ? { camera } : { node: selectedNode };
            const key = `empty:${scene.ids.nodes[selectedNode]}`;
            // the node a generated camera path's camera looks at, which the path moves as it plays
            const path = animation?.tracks.find(
                (t) => !isKeyed(t) && doc.nodes[t.target.node]?.lookAt?.node === selectedNode
            );
            const pathCamera = path && !isKeyed(path) ? cameras.findIndex((c) => c.node === path.target.node) : -1;
            rowSelections.set(key, { kind: 'node', id: scene.ids.nodes[selectedNode] });
            rows.push({
                key,
                depth: 0,
                label: groupLabel(doc, target),
                icon: groupIcon(target),
                kind: 'group',
                note:
                    camera >= 0 && !isLocked(cameras[camera])
                        ? "User controlled: animations can't move it"
                        : pathCamera >= 0
                          ? `${elementLabel(doc, 'camera', pathCamera)}'s camera path moves it`
                          : 'Key it with ◆ or Enter'
            });
        }
        if (incoming && incomingTrack < 0) {
            rows.push({ key: 'incoming', depth: 0, label: incoming.label, icon: 'node-splat', branch: true, open: true });
            rows.push({ key: 'incoming:track', depth: 1, label: 'Sequence time' });
            incomingRow = 'incoming:track';
        }
        const sorted = [...keyTimes].sort((a, b) => a - b);
        return { rows, keys, clips, sources, ranges, keyTimes: sorted, rowTracks, rowSelections, incomingRow };
    }, [scene, doc, animation, animationIds, index, duration, closed, sequences, incoming, only, selectedNode]);

    // the row the selection is: the animation, a track, or the first group on the selection's node
    // (or of the element on none)
    const isSelectedGroup = (key: string) => {
        const s = rowSelections.get(key);
        if (selectedNode !== undefined) return s?.kind === 'node' && s.id === scene.ids.nodes[selectedNode];
        return s?.kind === 'element' && sceneSelection.kind === 'element' && s.id === sceneSelection.id;
    };
    const selectedRow =
        sceneSelection.kind === 'animation'
            ? sceneSelection.id === animationId
                ? 'animation'
                : null
            : sceneSelection.kind === 'track'
              ? `track:${sceneSelection.id}`
              : (rows.find((r) => r.kind === 'group' && isSelectedGroup(r.key))?.key ?? null);

    const span = useMemo(() => ({ start: 0, end: duration }), [duration]);
    const limits = useMemo(
        () => ({ min: -1, max: Math.max(duration * 1.5, duration + 2), minSpan: 10 / fps }),
        [duration, fps]
    );
    // the selected keys and clips still there, as an undo may have taken some
    const selected = useMemo(() => {
        const present = new Set([...keys.map((k) => k.id), ...clips.map((c) => c.id)]);
        return new Set([...selection].filter((id) => present.has(id)));
    }, [keys, clips, selection]);

    const step = (direction: -1 | 1, unit: StepUnit) => {
        setPlaying(false);
        const t = time.get();
        if (unit === 'end') time.set(direction < 0 ? 0 : duration);
        else if (unit === 'frame') time.set(Math.min(duration, Math.max(0, snap(t) + direction / fps)));
        else {
            const next =
                direction > 0
                    ? keyTimes.find((k) => k > t + EPSILON)
                    : [...keyTimes].reverse().find((k) => k < t - EPSILON);
            if (next !== undefined) time.set(next);
        }
    };

    const togglePlay = (play = !playing) => {
        // a finished animation that plays once starts again
        if (play && animation?.loopMode === 'none' && time.get() >= duration - EPSILON) time.set(0);
        setPlaying(play);
    };

    // an edit that leaves keys selected
    const commit = (result: KeyEdit | string) => {
        if (typeof result === 'string') {
            onChange(result);
            return;
        }
        onChange(result.scene);
        if (result.message) onChange(result.message);
        setSelection(new Set(result.selection));
    };
    const remove = (ids: string[]) => {
        onChange(deleteKeys(scene, index, ids));
        setSelection(new Set());
    };
    const copy = (ids: string[]) => setClipboard(copyKeys(scene, index, ids));
    const paste = (at = snap(time.get())) => {
        if (clipboard) commit(pasteKeys(scene, index, clipboard, at));
    };
    // cuts the row's tracks, or every track with no row, at a time
    const cut = (row: string | null, at = snap(time.get())) =>
        commit(cutAt(scene, index, row ? (rowTracks.get(row) ?? []) : (animation?.tracks ?? []).map((_, t) => t), at));

    const sequenceOf = (id: string) => sources.get(id) ?? null;
    const removeClips = (ids: string[]) => {
        onChange(deleteClips(scene, index, ids));
        setSelection(new Set());
    };

    // Add Key at the playhead: looking through a camera, the view's pose on it; otherwise the
    // selection as it's shown, a camera's pose or a node's transform
    const keySelection = () => {
        const at = snap(time.get());
        if (through && camera !== null && editor) {
            commit(keyPose(scene, index, camera, at, editor.viewPose(poseSpace(doc, camera)), selected));
        } else if (keyTarget?.kind === 'camera') {
            const own = cameraPose(doc, keyTarget.index);
            const pose = keying.shownPose(keyTarget.index, time.get()) ?? own;
            if (pose) commit(keyPose(scene, index, keyTarget.index, at, pose, selected));
        } else if (keyTarget?.kind === 'node') {
            const own = doc.nodes[keyTarget.index]?.transform ?? {};
            const transform = keying.shownTransform(keyTarget.index, time.get()) ?? {
                position: own.position ?? [0, 0, 0],
                rotation: own.rotation ?? [0, 0, 0],
                scale: own.scale ?? 1
            };
            commit(keyTransform(scene, index, keyTarget.index, at, transform, selected));
        } else {
            onChange('Select a camera or a node to key, or look through a camera');
        }
    };

    useTimelineShortcuts({
        onTogglePlay: () => togglePlay(),
        onStep: step,
        commands: { 'Shift+Enter': () => cut(selectedRow), Enter: () => animation && keySelection() }
    });

    const menu = (target: LanesMenuTarget): (ContextMenuItem | null)[] => {
        if ('clip' in target) {
            const row = clips.find((c) => c.id === target.clip)?.row ?? null;
            return [
                { text: 'Cut here', shortcut: '⇧↵', onSelect: () => cut(row, target.time) },
                { text: 'Reverse', onSelect: () => onChange(reverseClip(scene, index, target.clip)) },
                null,
                { text: 'Delete', shortcut: '⌫', destructive: true, onSelect: () => removeClips([target.clip]) }
            ];
        }
        if ('row' in target) {
            return [
                { text: 'Paste here', shortcut: '⌘V', disabled: !clipboard, onSelect: () => paste(target.time) },
                { text: 'Cut here', shortcut: '⇧↵', onSelect: () => cut(target.row, target.time) }
            ];
        }
        const ids = target.keys;
        const key = ids.length === 1 ? keys.find((k) => k.id === ids[0]) : undefined;
        const half = key?.shape === 'cut-out' || key?.shape === 'cut-in';
        return [
            { text: 'Copy', shortcut: '⌘C', onSelect: () => copy(ids) },
            {
                text: 'Cut',
                shortcut: '⌘X',
                onSelect: () => {
                    copy(ids);
                    remove(ids);
                }
            },
            { text: 'Duplicate', shortcut: '⌘D', onSelect: () => commit(duplicateKeys(scene, index, ids)) },
            ...(half
                ? [{ text: 'Remove cut, keep this half', onSelect: () => onChange(removeCut(scene, index, ids[0])) }]
                : []),
            null,
            { text: 'Delete', shortcut: '⌫', destructive: true, onSelect: () => remove(ids) }
        ];
    };

    // a row's own menu: a camera's adds a path the viewer makes, a track's deletes it
    const rowMenu = (key: string): ContextMenuItem[] => {
        const tracks = rowTracks.get(key);
        if (key.startsWith('track:') && tracks) {
            return [
                {
                    text: 'Delete track',
                    icon: 'delete',
                    shortcut: '⌫',
                    destructive: true,
                    onSelect: () => onChange(removeTrack(scene, index, tracks[0]), { kind: 'animation', id: animationId })
                }
            ];
        }
        const chosen = rowSelections.get(key);
        const node = chosen?.kind === 'node' ? scene.ids.nodes.indexOf(chosen.id) : -1;
        const camera = node >= 0 ? (doc.elements?.camera ?? []).findIndex((c) => c.node === node) : -1;
        if (key === 'animation' || camera < 0) return [];
        return [{ text: 'Add camera path', icon: 'plus', onSelect: () => onChange(setCameraPath(scene, index, camera, 'auto')) }];
    };

    if (!animation) {
        return (
            <div className="timeline-panel timeline-empty">
                This experience has no animations.
                <Button icon="plus" onClick={create}>
                    New animation
                </Button>
            </div>
        );
    }

    return (
        <div className="timeline-panel">
            <TimelineView
                label="Timeline"
                view={view}
                onViewChange={setView}
                limits={limits}
                span={span}
                header={
                    <Transport
                        playing={playing}
                        onPlayingChange={togglePlay}
                        onStep={step}
                        time={time}
                        format={frames}
                        parse={(text) =>
                            /^-?\d+$/.test(text) ? Math.min(duration, Math.max(0, Number(text) / fps)) : null
                        }
                        onTimeChange={(t) => {
                            setPlaying(false);
                            time.set(t);
                        }}
                        start={
                            <>
                                <span className="timeline-picker">
                                    <SelectInput
                                        label="Animation"
                                        value={String(index)}
                                        options={animations.map((a, i) => ({
                                            value: String(i),
                                            label: a.name ?? `Animation ${i}`
                                        }))}
                                        onChange={(v) => onAnimationChange(scene.ids.animations[Number(v)].id)}
                                    />
                                </span>
                                <MenuButton
                                    look="icon"
                                    icon="more"
                                    label="Animations"
                                    items={[
                                        { text: 'New animation', icon: 'plus', onSelect: create },
                                        {
                                            text: 'Duplicate',
                                            icon: 'copy',
                                            onSelect: () => {
                                                const copy = duplicateAnimation(scene, index);
                                                onChange(copy.scene, { kind: 'animation', id: copy.id });
                                            }
                                        },
                                        null,
                                        {
                                            text: 'Delete',
                                            icon: 'delete',
                                            onSelect: () => onChange(deleteAnimation(scene, index))
                                        }
                                    ]}
                                />
                            </>
                        }
                        end={
                            <>
                                <span className="timeline-facts">
                                    {`${frames(duration)} frames, ${LOOP_WORDS[animation.loopMode]}${animation.tracks.length ? '' : '; Enter keys the selection'}`}
                                </span>
                                <TransportButton
                                    icon="key-add"
                                    label={through && camera !== null ? 'Key the view' : 'Key the selection'}
                                    onClick={keySelection}
                                />
                                <TransportButton
                                    icon="record"
                                    label="Auto-key: edits to what the animation moves key it"
                                    active={keying.autoKey}
                                    record
                                    onClick={() => keying.setAutoKey(!keying.autoKey)}
                                />
                                <TransportButton
                                    icon="shown"
                                    label="Look through the camera"
                                    active={through}
                                    disabled={
                                        camera === null ? 'Select a camera to look through: this animation moves none' : undefined
                                    }
                                    onClick={() => setThrough(!through)}
                                />
                                <TransportButton
                                    icon="filter"
                                    label="Only show selected"
                                    active={only}
                                    onClick={() => setOnly(!only)}
                                />
                            </>
                        }
                    />
                }
                ruler={
                    <TimeRuler
                        format={frames}
                        steps={(px) => tickSteps(px, { fps })}
                        snap={snap}
                        onScrub={(t, phase) => {
                            if (phase === 'start') setPlaying(false);
                            time.set(Math.min(duration, Math.max(0, t)));
                        }}
                    />
                }
                list={
                    <TrackList
                        label="Tracks"
                        rows={rows}
                        selected={selectedRow}
                        onSelect={(key) => {
                            const chosen = rowSelections.get(key);
                            if (chosen) onSelect(chosen);
                        }}
                        onDelete={(key) => {
                            const tracks = rowTracks.get(key);
                            if (key.startsWith('track:') && tracks) {
                                onChange(removeTrack(scene, index, tracks[0]), { kind: 'animation', id: animationId });
                            }
                        }}
                        wrapRow={(row, element) => {
                            const items = rowMenu(row.key);
                            return items.length ? (
                                <ContextMenu
                                    key={row.key}
                                    items={items}
                                    onOpenChange={(opened) => {
                                        const chosen = rowSelections.get(row.key);
                                        if (opened && chosen) onSelect(chosen);
                                    }}
                                >
                                    {element}
                                </ContextMenu>
                            ) : (
                                element
                            );
                        }}
                        onToggle={(key, open) =>
                            setClosed((set) => {
                                const next = new Set(set);
                                if (open) next.delete(key);
                                else next.add(key);
                                return next;
                            })
                        }
                    />
                }
                lanes={
                    <KeyLanes
                        label="Keys"
                        rows={rows}
                        keys={keys}
                        ranges={ranges}
                        selection={selected}
                        onSelectionChange={(ids) => setSelection(new Set(ids))}
                        activeRow={selectedRow}
                        snap={snap}
                        constrainDrag={({ ids, delta, copy: copying }) =>
                            constrainMove(scene, index, ids, delta, copying)
                        }
                        onDrop={({ ids, delta, copy: copying }) => commit(moveKeys(scene, index, ids, delta, copying))}
                        onDelete={remove}
                        onCopy={copy}
                        onCut={(ids) => {
                            copy(ids);
                            remove(ids);
                        }}
                        onPaste={() => paste()}
                        onDuplicate={(ids) => commit(duplicateKeys(scene, index, ids))}
                        nudgeStep={1 / fps}
                        contextMenu={menu}
                        clips={clips}
                        constrainClip={({ id, ...edit }) => clipLanding(scene, index, id, edit, sequenceOf(id))}
                        onClipDrop={({ id, ...edit }) => onChange(editClip(scene, index, id, edit, sequenceOf(id)))}
                        onClipDelete={removeClips}
                        incoming={incoming && { label: incoming.label }}
                        placeIncoming={(_, at) => {
                            const landed = incoming && sequenceLanding(scene, index, incoming.splat, at, incoming.sequence);
                            return landed && incomingRow ? { row: incomingRow, start: landed.clip.start, end: landed.clip.end } : null;
                        }}
                        onIncomingDrop={(_, at) => {
                            if (!incoming) return;
                            const added = addSequenceClip(scene, index, incoming.splat, at, incoming.sequence);
                            if (typeof added === 'string') {
                                onChange(added);
                                return;
                            }
                            onChange(added.scene);
                            setSelection(new Set([added.clip]));
                        }}
                    />
                }
                playhead={<Playhead time={time} format={frames} follow={playing} />}
            />
        </div>
    );
};

export { groupLabel, TimelinePanel };
