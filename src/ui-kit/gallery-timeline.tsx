import { useEffect, useMemo, useState } from 'react';

import {
    createTimeSignal,
    fitView,
    KeyButton,
    KeyLanes,
    Playhead,
    PropertyRow,
    SelectInput,
    SliderInput,
    tickSteps,
    TimelineView,
    TimeRuler,
    TrackList,
    Transport
} from '.';
import type {
    ClipDrag,
    KeyDrag,
    KeyState,
    StepUnit,
    TimelineClip,
    TimelineKey,
    TimeSignal,
    TimeView,
    TrackRow
} from '.';

// The gallery's timeline, live over a small made-up animation, with time in seconds shown as
// frames: a camera track with a cut, a field of view track, and a rocket's spin that repeats every
// two seconds (its repeats drawn as locked keys), a sequence's clips, moved and trimmed between
// their neighbours, and a lamp with no keys, its lane saying so. Moving a key onto another replaces it; keys stay within their track. This is
// the gallery's own model, standing in for an owner's.

type DemoKey = { id: string; time: number };
type DemoTrack = { row: string; label: string; group: string; repeat?: number; keys: DemoKey[] };

const GROUPS = [
    { key: 'camera', label: 'Camera', icon: 'camera-panel' },
    { key: 'rocket', label: 'Rocket', icon: 'group' },
    { key: 'splat', label: 'Dancer', icon: 'node-splat' },
    { key: 'lamp', label: 'Lamp', icon: 'group' }
];

type DemoClip = { id: string; start: number; end: number };

const CLIPS: DemoClip[] = [
    { id: 'c1', start: 0.5, end: 2.5 },
    { id: 'c2', start: 3, end: 5.5 }
];

let nextId = 0;
const newId = () => `k${++nextId}`;
const keysAt = (...times: number[]) => times.map((time) => ({ id: newId(), time }));

const INITIAL: DemoTrack[] = [
    { row: 'pose', label: 'Position and look at', group: 'camera', keys: keysAt(0, 1.5, 3, 3, 4.5, 6) },
    { row: 'fov', label: 'Field of view', group: 'camera', keys: keysAt(0, 6) },
    { row: 'spin', label: 'Rotation', group: 'rocket', repeat: 2, keys: keysAt(0, 1, 2) }
];

const ANIMATIONS = [
    { value: 'entrance', label: 'Entrance' },
    { value: 'orbit', label: 'Orbit' }
] as const;

const RATES = [
    { value: '24', label: '24 fps' },
    { value: '30', label: '30 fps' },
    { value: '60', label: '60 fps' }
] as const;

const EPSILON = 1e-6;
const same = (a: number, b: number) => Math.abs(a - b) < EPSILON;

/** The frame a signal is on, re-rendering only when it changes frame. */
const useFrame = (time: TimeSignal, fps: number) => {
    const [frame, setFrame] = useState(() => Math.round(time.get() * fps));
    useEffect(() => time.subscribe((t) => setFrame(Math.round(t * fps))), [time, fps]);
    return frame;
};

/** The timeline, live: play, scrub, select and drag keys, zoom and pan, drag the end, resize the list. */
const GalleryTimeline = () => {
    const [fps, setFps] = useState(30);
    const [duration, setDuration] = useState(6);
    const [view, setView] = useState<TimeView>(() => fitView(0, 6));
    const [playing, setPlaying] = useState(false);
    const [loop, setLoop] = useState(true);
    const [animation, setAnimation] = useState<(typeof ANIMATIONS)[number]['value']>('entrance');
    const [tracks, setTracks] = useState(INITIAL);
    const [closed, setClosed] = useState<Set<string>>(new Set());
    const [activeRow, setActiveRow] = useState<string | null>('pose');
    const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
    const [clipboard, setClipboard] = useState<{ row: string; offset: number }[]>([]);
    const [clips, setClips] = useState(CLIPS);
    const time = useMemo(() => createTimeSignal(0), []);
    const frame = useFrame(time, fps);

    const snap = (t: number) => Math.round(t * fps) / fps;
    const span = useMemo(() => ({ start: 0, end: duration }), [duration]);
    const limits = useMemo(() => ({ min: -1, max: Math.max(duration * 1.5, 10), minSpan: 10 / fps }), [duration, fps]);
    const endOf = (track: DemoTrack) => track.repeat ?? duration;

    // the clock, while playing
    useEffect(() => {
        if (!playing) return;
        let last = performance.now();
        let id = requestAnimationFrame(function tick(now) {
            let t = time.get() + (now - last) / 1000;
            last = now;
            if (t >= duration) {
                if (!loop) {
                    time.set(duration);
                    setPlaying(false);
                    return;
                }
                t %= duration;
            }
            time.set(t);
            id = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(id);
    }, [playing, loop, duration, time]);

    // the rows: each group, then its tracks while it's open
    const rows: TrackRow[] = GROUPS.flatMap((group) => {
        if (group.key === 'lamp') {
            return [{ key: group.key, depth: 0, label: group.label, icon: group.icon, note: 'No keys yet' }];
        }
        const open = !closed.has(group.key);
        const head: TrackRow = { key: group.key, depth: 0, label: group.label, icon: group.icon, branch: true, open };
        if (!open) return [head];
        if (group.key === 'splat') return [head, { key: 'sequence', depth: 1, label: 'Sequence time' }];
        return [
            head,
            ...tracks
                .filter((t) => t.group === group.key)
                .map((t): TrackRow => {
                    const keyed = t.keys.some((k) => same(k.time, frame / fps));
                    const keyState: KeyState = keyed ? 'keyed' : t.keys.length ? 'animated' : 'none';
                    return {
                        key: t.row,
                        depth: 1,
                        label: t.label,
                        keyState,
                        keyTitle: keyed ? 'Remove the key here' : 'Add a key here'
                    };
                })
        ];
    });

    // the keys: each track's, its cuts as halves, its repeats locked, and a summary on each group
    const keys: TimelineKey[] = [];
    for (const track of tracks) {
        track.keys.forEach((k, i) => {
            const cutOut = track.keys[i + 1] && same(track.keys[i + 1].time, k.time);
            const cutIn = i > 0 && same(track.keys[i - 1].time, k.time);
            keys.push({
                id: k.id,
                row: track.row,
                time: k.time,
                shape: cutOut ? 'cut-out' : cutIn ? 'cut-in' : undefined
            });
        });
        if (track.repeat) {
            for (let pass = 1; pass * track.repeat < duration; pass++) {
                for (const k of track.keys) {
                    const t = k.time + pass * track.repeat;
                    if (t <= duration && !same(k.time, track.repeat)) {
                        keys.push({ id: `${k.id}@${pass}`, row: track.row, time: t, locked: true });
                    }
                }
            }
        }
    }
    for (const group of GROUPS) {
        const members = new Map<number, string[]>();
        for (const track of tracks.filter((t) => t.group === group.key)) {
            for (const k of track.keys) {
                const at = [...members.keys()].find((t) => same(t, k.time)) ?? k.time;
                members.set(at, [...(members.get(at) ?? []), k.id]);
            }
        }
        for (const [t, ids] of members) {
            keys.push({ id: `${group.key}@${t}`, row: group.key, time: t, shape: 'summary', members: ids });
        }
    }
    const ranges = tracks.filter((t) => t.repeat).map((t) => ({ row: t.row, start: 0, end: endOf(t) }));
    const timelineClips: TimelineClip[] = clips.map((c, i) => ({
        ...c,
        row: 'sequence',
        label: `Clip ${i + 1}`,
        title: 'Drag to move it; drag an edge to trim it'
    }));

    // a clip kept between its neighbours and within the clock, a frame long at least
    const constrainClip = ({ id, edge, time: t }: ClipDrag) => {
        const i = clips.findIndex((c) => c.id === id);
        const clip = clips[i];
        const lo = i > 0 ? clips[i - 1].end : 0;
        const hi = i + 1 < clips.length ? clips[i + 1].start : duration;
        const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
        if (edge === 'move') {
            const start = clamp(t, lo, hi - (clip.end - clip.start));
            return { start, end: start + clip.end - clip.start };
        }
        return edge === 'start'
            ? { start: clamp(t, lo, clip.end - 1 / fps), end: clip.end }
            : { start: clip.start, end: clamp(t, clip.start + 1 / fps, hi) };
    };

    // a drag kept within each track; the keys it lands on are replaced
    const constrainDrag = ({ ids, delta }: KeyDrag) => {
        const moving = new Set(ids);
        let d = delta;
        for (const track of tracks) {
            const times = track.keys.filter((k) => moving.has(k.id)).map((k) => k.time);
            if (!times.length) continue;
            d = Math.max(d, -Math.min(...times));
            d = Math.min(d, endOf(track) - Math.max(...times));
        }
        const collisions = tracks.flatMap((track) => {
            const landing = track.keys.filter((k) => moving.has(k.id)).map((k) => k.time + d);
            return track.keys.filter((k) => !moving.has(k.id) && landing.some((t) => same(t, k.time))).map((k) => k.id);
        });
        return { delta: d, collisions };
    };

    const onDrop = (dragged: KeyDrag) => {
        const { delta, collisions } = constrainDrag(dragged);
        const moving = new Set(dragged.ids);
        const gone = new Set(collisions);
        const made: string[] = [];
        setTracks(
            tracks.map((track) => {
                const moved = track.keys
                    .filter((k) => moving.has(k.id))
                    .map((k) => {
                        if (!dragged.copy) return { ...k, time: k.time + delta };
                        const id = newId();
                        made.push(id);
                        return { id, time: k.time + delta };
                    });
                if (!moved.length) return track;
                const kept = track.keys.filter((k) => !gone.has(k.id) && (dragged.copy || !moving.has(k.id)));
                return { ...track, keys: [...kept, ...moved].sort((a, b) => a.time - b.time) };
            })
        );
        setSelection(new Set(dragged.copy ? made : dragged.ids));
    };

    const remove = (ids: string[]) => {
        const gone = new Set(ids);
        setTracks((list) => list.map((t) => ({ ...t, keys: t.keys.filter((k) => !gone.has(k.id)) })));
        setSelection(new Set());
    };

    const addKey = (row: string, t: number) => {
        const track = tracks.find((tr) => tr.row === row);
        if (!track || t < 0 || t > endOf(track) || track.keys.some((k) => same(k.time, t))) return;
        const id = newId();
        setTracks((list) =>
            list.map((tr) =>
                tr.row === row ? { ...tr, keys: [...tr.keys, { id, time: t }].sort((a, b) => a.time - b.time) } : tr
            )
        );
        setSelection(new Set([id]));
    };

    const copy = (ids: string[]) => {
        const chosen = tracks.flatMap((t) =>
            t.keys.filter((k) => ids.includes(k.id)).map((k) => ({ row: t.row, time: k.time }))
        );
        const first = Math.min(...chosen.map((c) => c.time));
        setClipboard(chosen.map((c) => ({ row: c.row, offset: c.time - first })));
    };

    // pasted at the playhead, each key on its own row
    const paste = () => {
        const at = snap(time.get());
        const made: string[] = [];
        setTracks(
            tracks.map((track) => {
                const add = clipboard
                    .filter((c) => c.row === track.row && at + c.offset <= endOf(track) + EPSILON)
                    .map((c) => ({ id: newId(), time: at + c.offset }));
                if (!add.length) return track;
                made.push(...add.map((k) => k.id));
                const kept = track.keys.filter((k) => !add.some((a) => same(a.time, k.time)));
                return { ...track, keys: [...kept, ...add].sort((a, b) => a.time - b.time) };
            })
        );
        setSelection(new Set(made));
    };

    const allKeys = tracks.flatMap((t) => t.keys.map((k) => k.time)).sort((a, b) => a - b);
    const step = (direction: -1 | 1, unit: StepUnit) => {
        setPlaying(false);
        const t = time.get();
        if (unit === 'end') time.set(direction < 0 ? 0 : duration);
        else if (unit === 'frame') time.set(Math.min(duration, Math.max(0, snap(t) + direction / fps)));
        else {
            const next =
                direction > 0
                    ? allKeys.find((k) => k > t + EPSILON)
                    : [...allKeys].reverse().find((k) => k < t - EPSILON);
            if (next !== undefined) time.set(next);
        }
    };

    const frames = (t: number) => String(Math.round(t * fps));

    return (
        <TimelineView
            label="Gallery timeline"
            className="h-[260px] overflow-hidden rounded-kit-island"
            view={view}
            onViewChange={setView}
            limits={limits}
            span={span}
            header={
                <Transport
                    playing={playing}
                    onPlayingChange={setPlaying}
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
                    loop={loop}
                    onLoopChange={setLoop}
                    start={
                        <span className="w-[140px]">
                            <SelectInput
                                label="Animation"
                                value={animation}
                                options={ANIMATIONS}
                                onChange={setAnimation}
                            />
                        </span>
                    }
                    end={
                        <span className="w-[90px]">
                            <SelectInput
                                label="Frame rate"
                                value={String(fps) as (typeof RATES)[number]['value']}
                                options={RATES}
                                onChange={(v) => setFps(Number(v))}
                            />
                        </span>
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
                    onSpanEndChange={(end) =>
                        setDuration(Math.max(2, Math.max(...allKeys.filter((k) => k > 0), 0), end))
                    }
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
                    onKeyClick={(row) => {
                        const at = frame / fps;
                        const track = tracks.find((t) => t.row === row);
                        const here = track?.keys.filter((k) => same(k.time, at)) ?? [];
                        if (here.length) remove(here.map((k) => k.id));
                        else addKey(row, at);
                    }}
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
                    constrainDrag={constrainDrag}
                    onDrop={onDrop}
                    onDelete={remove}
                    onCopy={copy}
                    onCut={(ids) => {
                        copy(ids);
                        remove(ids);
                    }}
                    onPaste={paste}
                    onLaneDoubleClick={addKey}
                    nudgeStep={1 / fps}
                    clips={timelineClips}
                    constrainClip={constrainClip}
                    onClipDrop={(dragged) =>
                        setClips(clips.map((c) => (c.id === dragged.id ? { ...c, ...constrainClip(dragged) } : c)))
                    }
                    onClipDelete={(ids) => setClips(clips.filter((c) => !ids.includes(c.id)))}
                    contextMenu={(target) =>
                        'clip' in target
                            ? [
                                  {
                                      text: 'Delete',
                                      icon: 'delete',
                                      destructive: true,
                                      shortcut: '⌫',
                                      onSelect: () => setClips(clips.filter((c) => c.id !== target.clip))
                                  }
                              ]
                            : 'keys' in target
                            ? [
                                  { text: 'Copy', icon: 'copy', shortcut: '⌘C', onSelect: () => copy(target.keys) },
                                  null,
                                  {
                                      text: 'Delete',
                                      icon: 'delete',
                                      destructive: true,
                                      shortcut: '⌫',
                                      onSelect: () => remove(target.keys)
                                  }
                              ]
                            : [
                                  { text: 'Add Key', icon: 'key-add', onSelect: () => addKey(target.row, target.time) },
                                  {
                                      text: 'Paste',
                                      icon: 'paste',
                                      shortcut: '⌘V',
                                      disabled: !clipboard.length,
                                      onSelect: paste
                                  }
                              ]
                    }
                />
            }
            playhead={<Playhead time={time} format={frames} follow={playing} />}
        />
    );
};

const STATES: KeyState[] = ['none', 'animated', 'keyed', 'changed'];

/** The key button's states, and one beside a value as an inspector would have it. */
const GalleryKeyButtons = () => {
    const [state, setState] = useState<KeyState>('animated');
    const [fov, setFov] = useState(60);
    return (
        <div className="flex flex-wrap items-center gap-6">
            {STATES.map((s) => (
                <span key={s} className="flex items-center gap-1 text-kit-dim">
                    <KeyButton state={s} onClick={() => undefined} />
                    {s}
                </span>
            ))}
            <div className="w-[320px] rounded-kit-island bg-kit-primary">
                <PropertyRow
                    label="Field of View"
                    adornment={
                        <KeyButton
                            state={state}
                            label="Key Field of View"
                            title={state === 'keyed' ? 'Remove the key' : 'Add a key'}
                            onClick={() => setState(state === 'keyed' ? 'animated' : 'keyed')}
                        />
                    }
                >
                    <SliderInput
                        value={fov}
                        min={10}
                        max={120}
                        step={1}
                        onChange={(v) => {
                            setFov(v);
                            setState('changed');
                        }}
                    />
                </PropertyRow>
            </div>
        </div>
    );
};

export { GalleryKeyButtons, GalleryTimeline };
