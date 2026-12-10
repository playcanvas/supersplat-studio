import { loopTime } from '@playcanvas/supersplat-viewer/authoring';
import type { ExperienceSettingsV3, TrackTarget } from '@playcanvas/supersplat-viewer/settings';
import { useEffect, useMemo, useState } from 'react';

import type { Editor } from '../editor/editor';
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
    moveKeys,
    pasteKeys,
    removeCut
} from '../scene/anim-ops';
import type { KeyClip, KeyEdit } from '../scene/anim-ops';
import { cameraPoses, groupTracks, posedCamera, repeats, trackLabel } from '../scene/animation';
import type { Scene, Selection } from '../scene/ops';
import {
    Button,
    createTimeSignal,
    fitView,
    KeyLanes,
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
    TimelineKey,
    TimeView,
    TrackRow
} from '../ui-kit';

import { ELEMENT_LABELS, KIND_ICONS } from './outliner';

// The timeline: one animation at a time, its tracks grouped by what they animate, its keys on
// lanes under a ruler in frames at the animation's frame rate. Studio's own clock plays it. The
// viewer shows its values at the playhead (splat weights and sequence frames, the sky, the fog);
// the cameras it moves follow in the viewport, and the view can look through the one it poses.
// Keys move, copy, paste, duplicate and delete, and tracks cut at the playhead (scene/anim-ops).

const SETTINGS: Record<string, { label: string; icon: string }> = {
    'background.skybox': { label: 'Sky', icon: 'sky' },
    'rendering.fog': { label: 'Fog', icon: 'fog' }
};

const LOOP_WORDS = { none: 'plays once', repeat: 'loops', pingpong: 'ping-pongs' } as const;

// what a group of tracks animates, named as the outliner names it
const groupLabel = (doc: ExperienceSettingsV3, target: TrackTarget) => {
    if ('setting' in target) return SETTINGS[target.setting]?.label ?? target.setting;
    if ('node' in target) return doc.nodes[target.node]?.name ?? `Node ${target.node}`;
    const [type, index] = Object.entries(target)[0] as [string, number];
    const elements = doc.elements as Record<string, { name?: string }[] | undefined> | undefined;
    return elements?.[type]?.[index]?.name ?? `${ELEMENT_LABELS[type]} ${index}`;
};

const groupIcon = (target: TrackTarget) =>
    'setting' in target ? (SETTINGS[target.setting]?.icon ?? 'colors') : KIND_ICONS[Object.keys(target)[0]];

type TimelinePanelProps = {
    scene: Scene;
    editor: Editor | null;
    /** An edit: the new scene, one undo step, or why it can't be done; and what to select after it. */
    onChange: (result: Scene | string, select?: Selection) => void;
    /** The animation shown, by id; null (or one gone) for the one the experience shows first. */
    animation: string | null;
    onAnimationChange: (id: string) => void;
};

/**
 * The timeline panel, docked under the workspace.
 *
 * @param props - The scene, the editor that previews it, and where its edits go.
 * @returns The panel.
 */
const TimelinePanel = ({ scene, editor, onChange, animation: shownId, onAnimationChange }: TimelinePanelProps) => {
    const { doc } = scene;
    const animations = doc.animations ?? [];
    const found = scene.ids.animations.findIndex((a) => a.id === shownId);
    const index =
        found >= 0 ? found : Math.min(doc.start?.timeline ?? doc.start?.animations?.[0] ?? 0, animations.length - 1);
    const animation = animations[index];
    const animationId = scene.ids.animations[index]?.id;
    const duration = animation?.duration ?? 0;
    const time = useMemo(() => createTimeSignal(0), []);
    const [playing, setPlaying] = useState(false);
    const [view, setView] = useState<TimeView>(() => fitView(0, animation?.duration ?? 5));
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
    const [activeRow, setActiveRow] = useState<string | null>(null);
    const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
    const [through, setThrough] = useState(false);
    const [clipboard, setClipboard] = useState<KeyClip | null>(null);
    const camera = animation ? posedCamera(animation) : null;
    const fps = animation ? frameRate(animation) : DEFAULT_FRAME_RATE;
    const frames = (t: number) => String(Math.round(t * fps));
    const snap = (t: number) => Math.round(t * fps) / fps;

    // another animation starts from its beginning, fitted, with nothing selected
    const [showing, setShowing] = useState(animationId);
    if (showing !== animationId) {
        setShowing(animationId);
        setPlaying(false);
        setSelection(new Set());
        setActiveRow(null);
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

    // the animation's values at the playhead: the viewer shows them, the cameras it moves follow,
    // and the view through the posed one
    useEffect(() => {
        if (!editor || !animation) return;
        const apply = (t: number) => {
            const poses = cameraPoses(doc, animation, t);
            editor.setPreview({ animation: index, time: t, poses });
            const pose = camera !== null ? poses.get(camera) : undefined;
            if (through && camera !== null && pose) editor.lookThrough(camera, pose);
        };
        apply(time.get());
        const off = time.subscribe(apply);
        return () => {
            off();
            editor.setPreview(null);
        };
    }, [editor, doc, animation, index, camera, through, time]);

    // the rows, keys and ranges: a group per target, its tracks under it while it's open
    const animationIds = scene.ids.animations[index];
    const { rows, keys, ranges, keyTimes, rowTracks } = useMemo(() => {
        const rows: TrackRow[] = [];
        const keys: TimelineKey[] = [];
        const ranges: LaneRange[] = [];
        const keyTimes = new Set<number>();
        // each row's tracks, by index: a group's, or a track's own
        const rowTracks = new Map<string, number[]>();
        if (!animation) return { rows, keys, ranges, keyTimes: [], rowTracks };
        for (const group of groupTracks(animation)) {
            rowTracks.set(group.key, group.tracks);
            const open = !closed.has(group.key);
            rows.push({
                key: group.key,
                depth: 0,
                label: groupLabel(doc, group.target),
                icon: groupIcon(group.target),
                branch: true,
                open
            });
            const members = new Map<number, string[]>();
            for (const ti of group.tracks) {
                const track = animation.tracks[ti];
                const { id: trackId, keys: keyIds } = animationIds.tracks[ti];
                const row = `track:${trackId}`;
                rowTracks.set(row, [ti]);
                if (open) rows.push({ key: row, depth: 1, label: trackLabel(track) });
                const { times } = track.keyframes;
                const shown: number[] = [];
                times.forEach((t, k) => {
                    const id = keyIds[k];
                    const cutOut = k + 1 < times.length && Math.abs(times[k + 1] - t) < EPSILON;
                    const cutIn = k > 0 && Math.abs(times[k - 1] - t) < EPSILON;
                    keys.push({ id, row, time: t, shape: cutOut ? 'cut-out' : cutIn ? 'cut-in' : undefined });
                    shown.push(t);
                    keyTimes.add(t);
                    const at = [...members.keys()].find((m) => Math.abs(m - t) < EPSILON) ?? t;
                    members.set(at, [...(members.get(at) ?? []), id]);
                });
                // a shorter track's repeats, locked, where no key already is
                repeats(track, duration).forEach((t, r) => {
                    if (shown.some((s) => Math.abs(s - t) < EPSILON)) return;
                    shown.push(t);
                    keys.push({ id: `${row}~${r}`, row, time: t, locked: true });
                });
                if (track.duration < duration - EPSILON) ranges.push({ row, start: 0, end: track.duration });
            }
            for (const [t, ids] of members) {
                keys.push({ id: `${group.key}@${t}`, row: group.key, time: t, shape: 'summary', members: ids });
            }
        }
        return { rows, keys, ranges, keyTimes: [...keyTimes].sort((a, b) => a - b), rowTracks };
    }, [doc, animation, animationIds, duration, closed]);

    const span = useMemo(() => ({ start: 0, end: duration }), [duration]);
    const limits = useMemo(
        () => ({ min: -1, max: Math.max(duration * 1.5, duration + 2), minSpan: 10 / fps }),
        [duration, fps]
    );
    // the selected keys still there, as an undo may have taken some
    const selected = useMemo(() => {
        const present = new Set(keys.map((k) => k.id));
        return new Set([...selection].filter((id) => present.has(id)));
    }, [keys, selection]);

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

    useTimelineShortcuts({
        onTogglePlay: () => togglePlay(),
        onStep: step,
        commands: { 'Shift+Enter': () => cut(activeRow) }
    });

    const menu = (target: LanesMenuTarget): (ContextMenuItem | null)[] => {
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
                            <TransportButton icon="plus" label="New animation" onClick={create} />
                                <TransportButton
                                    icon="copy"
                                    label="Duplicate the animation"
                                    onClick={() => {
                                        const copy = duplicateAnimation(scene, index);
                                        onChange(copy.scene, { kind: 'animation', id: copy.id });
                                    }}
                                />
                                <TransportButton
                                    icon="delete"
                                    label="Delete the animation"
                                    onClick={() => onChange(deleteAnimation(scene, index))}
                                />
                            </>
                        }
                        end={
                            <>
                                <span className="timeline-facts">
                                    {`${frames(duration)} frames, ${LOOP_WORDS[animation.loopMode]}`}
                                </span>
                                <TransportButton
                                    icon="shown"
                                    label="Look through the camera"
                                    active={through}
                                    disabled={camera === null ? 'This animation moves no camera' : undefined}
                                    onClick={() => setThrough(!through)}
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
                        selected={activeRow}
                        onSelect={setActiveRow}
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
                        activeRow={activeRow}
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
                    />
                }
                playhead={<Playhead time={time} format={frames} follow={playing} />}
            />
        </div>
    );
};

export { groupLabel, TimelinePanel };
