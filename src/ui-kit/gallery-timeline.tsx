import { useEffect, useMemo, useState } from 'react';

import {
    createTimeSignal,
    fitView,
    Playhead,
    SelectInput,
    tickSteps,
    TimelineView,
    TimeRuler,
    Transport,
    useTimeline
} from '.';
import type { StepUnit, TimeView } from '.';

// The gallery's timeline: the frame, ruler, playhead and transport over made-up rows, with time in
// seconds shown as frames. The rows and keys here are stand-ins until the track list and key
// lanes join the kit.

const ROWS = [
    { key: 'camera', label: 'Camera', depth: 0, keys: [] as number[] },
    { key: 'pose', label: 'Position and look at', depth: 1, keys: [0, 1.5, 3, 3, 4.5, 6] },
    { key: 'fov', label: 'Field of view', depth: 1, keys: [0, 6] },
    { key: 'rocket', label: 'Rocket', depth: 0, keys: [] },
    { key: 'transform', label: 'Transform', depth: 1, keys: [2, 2.5, 5] }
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

const ROW_HEIGHT = 24;

const KEYS = [...new Set(ROWS.flatMap((r) => r.keys))].sort((a, b) => a - b);

/** Stand-in lanes: a diamond at each key, laid out by the timeline's scale. */
const DemoLanes = () => {
    const { scale } = useTimeline();
    return (
        <div>
            {ROWS.map((row, i) => (
                <div
                    key={row.key}
                    className="relative"
                    style={{ height: ROW_HEIGHT, background: i % 2 ? 'rgb(255 255 255 / 2%)' : undefined }}
                >
                    {row.keys.map((t, k) => (
                        <span
                            key={k}
                            className="absolute top-1/2 h-2 w-2 bg-kit-accent-2"
                            style={{ left: scale.x(t), transform: 'translate(-50%, -50%) rotate(45deg)' }}
                        />
                    ))}
                </div>
            ))}
        </div>
    );
};

/** The timeline, live: play, scrub, zoom and pan, drag the end, resize the list. */
const GalleryTimeline = () => {
    const [fps, setFps] = useState(30);
    const [duration, setDuration] = useState(6);
    const [view, setView] = useState<TimeView>(() => fitView(0, 6));
    const [playing, setPlaying] = useState(false);
    const [loop, setLoop] = useState(true);
    const [animation, setAnimation] = useState<(typeof ANIMATIONS)[number]['value']>('entrance');
    const time = useMemo(() => createTimeSignal(0), []);

    const snap = (t: number) => Math.round(t * fps) / fps;
    const span = useMemo(() => ({ start: 0, end: duration }), [duration]);
    const limits = useMemo(() => ({ min: -1, max: Math.max(duration * 1.5, 10), minSpan: 10 / fps }), [duration, fps]);

    // the clock, while playing
    useEffect(() => {
        if (!playing) return;
        let last = performance.now();
        let frame = requestAnimationFrame(function tick(now) {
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
            frame = requestAnimationFrame(tick);
        });
        return () => cancelAnimationFrame(frame);
    }, [playing, loop, duration, time]);

    const step = (direction: -1 | 1, unit: StepUnit) => {
        setPlaying(false);
        const t = time.get();
        if (unit === 'end') time.set(direction < 0 ? 0 : duration);
        else if (unit === 'frame') time.set(Math.min(duration, Math.max(0, snap(t) + direction / fps)));
        else {
            const next = direction > 0 ? KEYS.find((k) => k > t + 1e-6) : [...KEYS].reverse().find((k) => k < t - 1e-6);
            if (next !== undefined) time.set(next);
        }
    };

    const frames = (t: number) => String(Math.round(t * fps));

    return (
        <TimelineView
            label="Gallery timeline"
            className="h-[240px] overflow-hidden rounded-kit-island"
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
                    onSpanEndChange={(end) => setDuration(Math.max(1, end))}
                />
            }
            list={
                <div>
                    {ROWS.map((row) => (
                        <div
                            key={row.key}
                            className={[
                                'flex items-center truncate',
                                row.depth ? 'text-kit-secondary' : 'text-kit-text'
                            ].join(' ')}
                            style={{ height: ROW_HEIGHT, paddingLeft: 8 + row.depth * 14 }}
                        >
                            {row.label}
                        </div>
                    ))}
                </div>
            }
            lanes={<DemoLanes />}
            playhead={<Playhead time={time} format={frames} follow={playing} />}
        />
    );
};

export { GalleryTimeline };
