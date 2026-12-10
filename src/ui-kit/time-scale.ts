import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore } from 'react';

// The time axis a timeline's pieces share: the visible range of time, how it maps to pixels, and
// the helpers that zoom, pan and fit it. Time is a plain number the owner gives meaning to
// (seconds in Studio); the kit only lays it out.

/** The range of time on show. */
type TimeView = { start: number; end: number };

/** How far the view may go: the earliest and latest time, and the narrowest and widest span. */
type TimeLimits = { min?: number; max?: number; minSpan?: number; maxSpan?: number };

/** A view laid across a width in px. */
type TimeScale = {
    view: TimeView;
    width: number;
    /** Pixels per unit of time. */
    pxPerUnit: number;
    /** A time's x in px from the start of the lanes. */
    x: (time: number) => number;
    /** The time at an x in px from the start of the lanes. */
    time: (x: number) => number;
};

/** A time that changes often (a playing clock), read and watched without re-rendering. */
type TimeSignal = {
    get: () => number;
    set: (time: number) => void;
    subscribe: (listener: (time: number) => void) => () => void;
};

/** A time as a number, re-rendered when it changes, or as a signal, followed without renders. */
type TimeInput = number | Pick<TimeSignal, 'get' | 'subscribe'>;

/** Major ticks, labelled, and minor ticks between them (0 for none), in units of time. */
type TickStep = { major: number; minor: number };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * A view kept within limits, its span first, then its place.
 *
 * @param view - The view asked for.
 * @param limits - How far it may go.
 * @returns The view, within the limits.
 */
const clampView = (view: TimeView, limits: TimeLimits = {}): TimeView => {
    const { min, max, minSpan = 1e-3 } = limits;
    const room = min !== undefined && max !== undefined ? max - min : Infinity;
    const span = clamp(view.end - view.start, minSpan, Math.min(limits.maxSpan ?? Infinity, room));
    let start = view.start;
    if (max !== undefined) start = Math.min(start, max - span);
    if (min !== undefined) start = Math.max(start, min);
    return { start, end: start + span };
};

/**
 * A view zoomed about a time, which stays where it is on screen.
 *
 * @param view - The view.
 * @param factor - Above 1 zooms out, below 1 in.
 * @param about - The time that stays put.
 * @param limits - How far the view may go.
 * @returns The zoomed view.
 */
const zoomView = (view: TimeView, factor: number, about: number, limits?: TimeLimits): TimeView => {
    const span = view.end - view.start;
    const next = clampView({ start: 0, end: span * factor }, { ...limits, min: undefined, max: undefined });
    const ratio = (next.end - next.start) / span;
    const start = about - (about - view.start) * ratio;
    return clampView({ start, end: start + span * ratio }, limits);
};

/**
 * A view moved along by an amount of time.
 *
 * @param view - The view.
 * @param delta - How far, in units of time.
 * @param limits - How far the view may go.
 * @returns The moved view.
 */
const panView = (view: TimeView, delta: number, limits?: TimeLimits): TimeView =>
    clampView({ start: view.start + delta, end: view.end + delta }, limits);

/**
 * A view showing a range of time whole, with a margin either side.
 *
 * @param start - The range's start.
 * @param end - Its end.
 * @param margin - The margin each side, as a fraction of the range.
 * @returns The view.
 */
const fitView = (start: number, end: number, margin = 0.04): TimeView => {
    const pad = Math.max(end - start, 1e-3) * margin;
    return { start: start - pad, end: end + pad };
};

/**
 * A view laid across a width.
 *
 * @param view - The view.
 * @param width - The width in px.
 * @returns The scale.
 */
const timeScale = (view: TimeView, width: number): TimeScale => {
    const pxPerUnit = Math.max(width, 1) / (view.end - view.start);
    return {
        view,
        width,
        pxPerUnit,
        x: (time) => (time - view.start) * pxPerUnit,
        time: (x) => view.start + x / pxPerUnit
    };
};

// generic steps: 1, 2 and 5 times a power of ten, in fifths (quarters for the 2s)
const DECIMAL_STEPS: TickStep[] = [];
for (let e = -3; e <= 5; e++) {
    for (const m of [1, 2, 5]) {
        const major = m * 10 ** e;
        DECIMAL_STEPS.push({ major, minor: major / (m === 2 ? 4 : 5) });
    }
}

// in seconds at a frame rate: whole frames below a second, then seconds and minutes
const frameSteps = (fps: number): TickStep[] => [
    ...[
        [1, 0],
        [2, 1],
        [5, 1],
        [10, 2]
    ]
        .filter(([frames]) => frames < fps)
        .map(([frames, minor]) => ({ major: frames / fps, minor: minor / fps })),
    ...[
        [1, 0.2],
        [2, 0.5],
        [5, 1],
        [10, 2],
        [15, 5],
        [30, 10],
        [60, 10],
        [120, 30],
        [300, 60],
        [600, 120],
        [1800, 300],
        [3600, 600]
    ].map(([major, minor]) => ({ major, minor }))
];

/**
 * The ticks for a scale: the finest major step at least `minPx` apart, and minor ticks between
 * them when they'd be at least 5px apart. With `fps`, time is seconds and steps fall on frames.
 *
 * @param pxPerUnit - The scale's pixels per unit of time.
 * @param options - The frame rate time is shown in, and the narrowest gap between labels.
 * @returns The step.
 */
const tickSteps = (pxPerUnit: number, { fps, minPx = 56 }: { fps?: number; minPx?: number } = {}): TickStep => {
    const steps = fps ? frameSteps(fps) : DECIMAL_STEPS;
    const step = steps.find((s) => s.major * pxPerUnit >= minPx) ?? steps[steps.length - 1];
    return step.minor * pxPerUnit >= 5 ? step : { major: step.major, minor: 0 };
};

/**
 * A time that changes often, for a playing clock: those following it get each change, and
 * nothing re-renders.
 *
 * @param initial - Its first time.
 * @returns The signal.
 */
const createTimeSignal = (initial = 0): TimeSignal => {
    let time = initial;
    const listeners = new Set<(time: number) => void>();
    return {
        get: () => time,
        set: (next) => {
            if (next === time) return;
            time = next;
            for (const listener of listeners) listener(next);
        },
        subscribe: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        }
    };
};

/**
 * Calls `apply` with a time now and on each change: for a number when it changes, for a signal
 * on each of its changes without a render. `apply` is called again when its own inputs change.
 *
 * @param input - The time.
 * @param apply - What to do with it, usually writing a style.
 */
const useTimeEffect = (input: TimeInput, apply: (time: number) => void) => {
    const latest = useRef(apply);
    useLayoutEffect(() => {
        latest.current = apply;
        apply(typeof input === 'number' ? input : input.get());
    });
    useLayoutEffect(() => {
        if (typeof input === 'number') return;
        return input.subscribe((time) => latest.current(time));
    }, [input]);
};

/**
 * A signal's time, re-rendering on each change: for what shows a value at the playhead outside the
 * timeline, such as an inspector.
 *
 * @param signal - The time.
 * @returns The time now.
 */
const useTimeValue = (signal: Pick<TimeSignal, 'get' | 'subscribe'>) =>
    useSyncExternalStore(signal.subscribe, signal.get);

/** What a timeline gives the pieces inside it. */
type TimelineContextValue = {
    scale: TimeScale;
    /** Asks for a new view, kept within the timeline's limits. */
    setView: (view: TimeView) => void;
    limits?: TimeLimits;
    /** The range that plays, such as an animation's duration; outside it is dimmed. */
    span?: TimeView;
};

const TimelineContext = createContext<TimelineContextValue | null>(null);

/**
 * The timeline a piece is in: its scale, view and span.
 *
 * @returns The timeline's context.
 */
const useTimeline = () => {
    const value = useContext(TimelineContext);
    if (!value) throw new Error('A timeline piece must be inside a TimelineView');
    return value;
};

export type { TickStep, TimeInput, TimeLimits, TimelineContextValue, TimeScale, TimeSignal, TimeView };
export {
    clampView,
    createTimeSignal,
    fitView,
    panView,
    tickSteps,
    TimelineContext,
    timeScale,
    useTimeEffect,
    useTimeValue,
    useTimeline,
    zoomView
};
