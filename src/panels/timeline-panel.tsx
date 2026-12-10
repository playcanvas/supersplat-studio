import { loopTime } from '@playcanvas/supersplat-viewer/authoring';
import type { ExperienceSettingsV3, TrackTarget } from '@playcanvas/supersplat-viewer/settings';
import { useEffect, useMemo, useState } from 'react';

import type { Editor } from '../editor/editor';
import { cameraPoses, groupTracks, posedCamera, repeats, trackLabel } from '../scene/animation';
import {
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
    TransportButton
} from '../ui-kit';
import type { LaneRange, StepUnit, TimelineKey, TimeView, TrackRow } from '../ui-kit';

import { ELEMENT_LABELS, KIND_ICONS } from './outliner';

// The timeline: one animation at a time, its tracks grouped by what they animate, its keys on
// lanes under a ruler in frames. Studio's own clock plays it. The viewer shows its values at the
// playhead (splat weights and sequence frames, the sky, the fog); the cameras it moves follow in
// the viewport, and the view can look through the one it poses. Read only for now.

/** Frames a second time is shown and snapped in. */
const FPS = 30;

const SETTINGS: Record<string, { label: string; icon: string }> = {
    'background.skybox': { label: 'Sky', icon: 'sky' },
    'rendering.fog': { label: 'Fog', icon: 'fog' }
};

const LOOP_WORDS = { none: 'plays once', repeat: 'loops', pingpong: 'ping-pongs' } as const;

const EPSILON = 1e-6;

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

const frames = (t: number) => String(Math.round(t * FPS));
const snap = (t: number) => Math.round(t * FPS) / FPS;

type TimelinePanelProps = {
    doc: ExperienceSettingsV3;
    editor: Editor | null;
};

/**
 * The timeline panel, docked under the workspace.
 *
 * @param props - The document, and the editor that previews it.
 * @returns The panel.
 */
const TimelinePanel = ({ doc, editor }: TimelinePanelProps) => {
    const animations = doc.animations ?? [];
    const [chosen, setChosen] = useState(() => doc.start?.timeline ?? doc.start?.animations?.[0] ?? 0);
    const index = Math.min(chosen, animations.length - 1);
    const animation = animations[index];
    const duration = animation?.duration ?? 0;
    const time = useMemo(() => createTimeSignal(0), []);
    const [playing, setPlaying] = useState(false);
    const [view, setView] = useState<TimeView>(() => fitView(0, animation?.duration ?? 5));
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
    const [activeRow, setActiveRow] = useState<string | null>(null);
    const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
    const [through, setThrough] = useState(false);
    const camera = animation ? posedCamera(animation) : null;

    const choose = (next: number) => {
        setChosen(next);
        setPlaying(false);
        setSelection(new Set());
        setActiveRow(null);
        time.set(0);
        setView(fitView(0, animations[next]?.duration ?? 5));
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
    const { rows, keys, ranges, keyTimes } = useMemo(() => {
        const rows: TrackRow[] = [];
        const keys: TimelineKey[] = [];
        const ranges: LaneRange[] = [];
        const keyTimes = new Set<number>();
        if (!animation) return { rows, keys, ranges, keyTimes: [] };
        for (const group of groupTracks(animation)) {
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
                const row = `track:${ti}`;
                if (open) rows.push({ key: row, depth: 1, label: trackLabel(track) });
                const { times } = track.keyframes;
                const shown: number[] = [];
                times.forEach((t, k) => {
                    const id = `${row}:${k}`;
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
        return { rows, keys, ranges, keyTimes: [...keyTimes].sort((a, b) => a - b) };
    }, [doc, animation, duration, closed]);

    const span = useMemo(() => ({ start: 0, end: duration }), [duration]);
    const limits = useMemo(
        () => ({ min: -1, max: Math.max(duration * 1.5, duration + 2), minSpan: 10 / FPS }),
        [duration]
    );

    if (!animation) return <div className="timeline-panel timeline-empty">This experience has no animations.</div>;

    const step = (direction: -1 | 1, unit: StepUnit) => {
        setPlaying(false);
        const t = time.get();
        if (unit === 'end') time.set(direction < 0 ? 0 : duration);
        else if (unit === 'frame') time.set(Math.min(duration, Math.max(0, snap(t) + direction / FPS)));
        else {
            const next =
                direction > 0
                    ? keyTimes.find((k) => k > t + EPSILON)
                    : [...keyTimes].reverse().find((k) => k < t - EPSILON);
            if (next !== undefined) time.set(next);
        }
    };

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
                        onPlayingChange={(play) => {
                            // a finished animation that plays once starts again
                            if (play && animation.loopMode === 'none' && time.get() >= duration - EPSILON) time.set(0);
                            setPlaying(play);
                        }}
                        onStep={step}
                        time={time}
                        format={frames}
                        parse={(text) =>
                            /^-?\d+$/.test(text) ? Math.min(duration, Math.max(0, Number(text) / FPS)) : null
                        }
                        onTimeChange={(t) => {
                            setPlaying(false);
                            time.set(t);
                        }}
                        start={
                            <span className="timeline-picker">
                                <SelectInput
                                    label="Animation"
                                    value={String(index)}
                                    options={animations.map((a, i) => ({
                                        value: String(i),
                                        label: a.name ?? `Animation ${i}`
                                    }))}
                                    onChange={(v) => choose(Number(v))}
                                />
                            </span>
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
                        steps={(px) => tickSteps(px, { fps: FPS })}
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
                        selection={selection}
                        onSelectionChange={(ids) => setSelection(new Set(ids))}
                        activeRow={activeRow}
                        snap={snap}
                        // read only for now: keys select but don't move
                        constrainDrag={() => null}
                        onDrop={() => undefined}
                    />
                }
                playhead={<Playhead time={time} format={frames} follow={playing} />}
            />
        </div>
    );
};

export { TimelinePanel };
