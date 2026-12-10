import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';

import {
    clampView,
    panView,
    tickSteps,
    TimelineContext,
    timeScale,
    useTimeEffect,
    useTimeline,
    zoomView
} from './time-scale';
import type { TickStep, TimeInput, TimeLimits, TimelineContextValue, TimeView } from './time-scale';

// A timeline's frame (TimelineView), its ruler (TimeRuler) and its playhead (Playhead), after
// the SuperSplat editor's timeline panel and the old Studio's strip: a list of tracks on the left,
// lanes on the right under a ruler, one vertical scroll for both, a playhead across ruler and
// lanes. What the rows and keys are, and what scrubbing does, are the owner's.

type Phase = 'start' | 'move' | 'end';

const LIST_MIN = 120;

// wheel deltas in px, whatever unit the device reports them in
const pixels = (e: WheelEvent, delta: number) =>
    e.deltaMode === 1 ? delta * 16 : e.deltaMode === 2 ? delta * 400 : delta;

/**
 * Follows a pointer from a press until it's let go, reporting each move and the end. It listens on
 * the window, so the drag carries on past the element; capture, where the browser grants it, keeps
 * the pointer's other events from what's under it. Returns a function that drops the drag
 * without ending it, as Escape does.
 */
const drag = (e: ReactPointerEvent<HTMLElement>, move: (e: PointerEvent, phase: Phase) => void) => {
    const id = e.pointerId;
    const stop = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
    };
    try {
        e.currentTarget.setPointerCapture(id);
    } catch {
        // not an active pointer (a synthetic event): the window's listeners still follow it
    }
    const onMove = (ev: PointerEvent) => {
        if (ev.pointerId === id) move(ev, 'move');
    };
    const onEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== id) return;
        stop();
        move(ev, 'end');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    move(e.nativeEvent, 'start');
    return stop;
};

type TimelineViewProps = {
    /** The range of time on show. */
    view: TimeView;
    onViewChange: (view: TimeView) => void;
    /** How far the view may zoom and pan. */
    limits?: TimeLimits;
    /** The range that plays, such as an animation's duration: time outside it is dimmed. */
    span?: TimeView;
    /** Above everything, usually a Transport. */
    header?: ReactNode;
    /** The ruler, usually a TimeRuler. */
    ruler: ReactNode;
    /** Above the list, beside the ruler, such as a filter. */
    corner?: ReactNode;
    /** The rows' names, on the left. */
    list: ReactNode;
    /** The rows' keys, on the right, laid out by the timeline's scale. */
    lanes: ReactNode;
    /** Drawn across ruler and lanes, usually a Playhead. */
    playhead?: ReactNode;
    /** The list's width in px; the timeline keeps its own when not given. */
    listWidth?: number;
    onListWidthChange?: (width: number) => void;
    /** Its accessible name. */
    label: string;
    className?: string;
};

/**
 * A timeline's frame: list and lanes scrolling together under a ruler, a splitter between them,
 * the playhead across both. Over the lanes, a sideways scroll pans time, Ctrl or Cmd with the
 * wheel (or a pinch) zooms about the pointer, and a middle drag pans both ways; over the ruler the
 * wheel zooms.
 *
 * @param props - The view and its limits, the span, and the pieces.
 * @returns The timeline.
 */
const TimelineView = ({
    view,
    onViewChange,
    limits,
    span,
    header,
    ruler,
    corner,
    list,
    lanes,
    playhead,
    listWidth: listWidthProp,
    onListWidthChange,
    label,
    className
}: TimelineViewProps) => {
    const [ownListWidth, setOwnListWidth] = useState(200);
    const listWidth = listWidthProp ?? ownListWidth;
    const body = useRef<HTMLDivElement>(null);
    const scroller = useRef<HTMLDivElement>(null);
    const lanesRef = useRef<HTMLDivElement>(null);
    const rulerRef = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);

    // the lanes' width, which the scroller's scrollbar takes from: the ruler and playhead match it
    useLayoutEffect(() => {
        const el = lanesRef.current;
        if (!el) return;
        const observer = new ResizeObserver(() => setWidth(el.clientWidth));
        observer.observe(el);
        setWidth(el.clientWidth);
        return () => observer.disconnect();
    }, []);

    // the view last asked for, and what asking needs: wheel events can come faster than renders,
    // and each must build on the one before
    const asked = useRef(view);
    const current = useRef({ onViewChange, limits, width });
    useLayoutEffect(() => {
        asked.current = view;
        current.current = { onViewChange, limits, width };
    }, [view, onViewChange, limits, width]);
    const setView = useCallback((next: TimeView) => {
        const clamped = clampView(next, current.current.limits);
        asked.current = clamped;
        current.current.onViewChange(clamped);
    }, []);

    const scale = useMemo(() => timeScale(view, width), [view, width]);
    const value = useMemo<TimelineContextValue>(
        () => ({ scale, setView, limits, span }),
        [scale, setView, limits, span]
    );

    // the wheel: a listener of its own, as React's is passive and can't keep the page still
    useEffect(() => {
        const el = body.current;
        if (!el) return;
        const onWheel = (e: WheelEvent) => {
            const scale = timeScale(asked.current, current.current.width);
            const left = lanesRef.current?.getBoundingClientRect().left ?? 0;
            const overRuler = rulerRef.current?.contains(e.target as Node);
            if (e.ctrlKey || e.metaKey || (overRuler && Math.abs(e.deltaY) > Math.abs(e.deltaX))) {
                e.preventDefault();
                const dy = Math.max(-50, Math.min(50, pixels(e, e.deltaY)));
                const about = scale.time(e.clientX - left);
                setView(zoomView(scale.view, Math.exp(dy * 0.01), about, current.current.limits));
                return;
            }
            const dx = pixels(e, e.deltaX || (e.shiftKey ? e.deltaY : 0));
            if (!dx) return;
            e.preventDefault();
            setView(panView(scale.view, dx / scale.pxPerUnit, current.current.limits));
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, [setView]);

    // a middle drag pans time and scrolls the rows
    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 1) return;
        e.preventDefault();
        const from = { x: e.clientX, y: e.clientY, view: asked.current, top: scroller.current?.scrollTop ?? 0 };
        drag(e, (ev) => {
            const pxPerUnit = timeScale(from.view, current.current.width).pxPerUnit;
            setView(panView(from.view, -(ev.clientX - from.x) / pxPerUnit, current.current.limits));
            if (scroller.current) scroller.current.scrollTop = from.top - (ev.clientY - from.y);
        });
    };

    const onSplitter = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const from = { x: e.clientX, width: listWidth };
        const max = (body.current?.clientWidth ?? 600) * 0.6;
        drag(e, (ev) => {
            const next = Math.round(Math.max(LIST_MIN, Math.min(max, from.width + ev.clientX - from.x)));
            setOwnListWidth(next);
            onListWidthChange?.(next);
        });
    };

    const dims =
        span && width > 0
            ? [
                  { left: 0, width: Math.max(0, Math.min(width, scale.x(span.start))) },
                  { left: Math.max(0, scale.x(span.end)), width: Math.max(0, width - Math.max(0, scale.x(span.end))) }
              ].filter((d) => d.width > 0)
            : [];

    return (
        <TimelineContext.Provider value={value}>
            <div
                className={['kit-timeline', className].filter(Boolean).join(' ')}
                role="group"
                aria-label={label}
                style={{ '--kit-timeline-list': `${listWidth}px` } as CSSProperties}
            >
                {header && <div className="kit-timeline-header">{header}</div>}
                <div ref={body} className="kit-timeline-body" onPointerDown={onPointerDown}>
                    <div className="kit-timeline-corner">{corner}</div>
                    <div ref={rulerRef} className="kit-timeline-ruler-cell">
                        <div style={{ width }}>{ruler}</div>
                    </div>
                    <div ref={scroller} className="kit-timeline-scroll">
                        <div className="kit-timeline-list">{list}</div>
                        <div ref={lanesRef} className="kit-timeline-lanes">
                            {lanes}
                        </div>
                    </div>
                    <div className="kit-timeline-overlay" style={{ width }}>
                        {dims.map((d, i) => (
                            <div key={i} className="kit-timeline-dim" style={{ left: d.left, width: d.width }} />
                        ))}
                        {playhead}
                    </div>
                    <div
                        className="kit-timeline-splitter"
                        role="separator"
                        aria-orientation="vertical"
                        aria-label="Resize the track list"
                        onPointerDown={onSplitter}
                    />
                </div>
            </div>
        </TimelineContext.Provider>
    );
};

type TimeRulerProps = {
    /** A tick's label: the time in the owner's units, such as frames or seconds. */
    format: (time: number, step: TickStep) => string;
    /** The ticks for a scale; 1, 2 and 5 steps when not given (see tickSteps for frames). */
    steps?: (pxPerUnit: number) => TickStep;
    /** Where a scrubbed time lands, such as the nearest frame. */
    snap?: (time: number) => number;
    /** Pressing and dragging on the ruler: each time, and `end` when it's let go. */
    onScrub?: (time: number, phase: Phase) => void;
    /** Dragging the span's end, when it may be changed: each end, and `end` when it's let go. */
    onSpanEndChange?: (end: number, phase: Phase) => void;
};

/**
 * The time ruler: ticks and labels for the view, the span shaded, scrubbing, and the span's end
 * as a handle when it may be dragged.
 *
 * @param props - How times are labelled and snapped, and what scrubbing and the handle do.
 * @returns The ruler.
 */
const TimeRuler = ({ format, steps, snap = (t) => t, onScrub, onSpanEndChange }: TimeRulerProps) => {
    const { scale, span } = useTimeline();
    const ref = useRef<HTMLDivElement>(null);
    const step = steps ? steps(scale.pxPerUnit) : tickSteps(scale.pxPerUnit);
    const timeAt = (clientX: number) => scale.time(clientX - (ref.current?.getBoundingClientRect().left ?? 0));

    const ticks: { time: number; major: boolean }[] = [];
    if (scale.width > 0) {
        const every = step.minor || step.major;
        const first = Math.ceil(scale.view.start / every - 1e-9);
        const last = Math.floor(scale.view.end / every + 1e-9);
        for (let i = first; i <= last && ticks.length < 2000; i++) {
            const time = i * every;
            const majors = time / step.major;
            ticks.push({ time, major: Math.abs(majors - Math.round(majors)) < 1e-6 });
        }
    }

    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || !onScrub) return;
        e.preventDefault();
        drag(e, (ev, phase) => onScrub(snap(timeAt(ev.clientX)), phase));
    };

    const onHandle = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 || !onSpanEndChange) return;
        e.preventDefault();
        e.stopPropagation();
        drag(e, (ev, phase) => onSpanEndChange(snap(timeAt(ev.clientX)), phase));
    };

    return (
        <div
            ref={ref}
            className={['kit-ruler', onScrub && 'scrubs'].filter(Boolean).join(' ')}
            onPointerDown={onPointerDown}
        >
            {span && (
                <div
                    className="kit-ruler-span"
                    style={{ left: scale.x(span.start), width: scale.x(span.end) - scale.x(span.start) }}
                />
            )}
            {ticks.map(({ time, major }) => (
                <div
                    key={time}
                    className={major ? 'kit-ruler-tick major' : 'kit-ruler-tick'}
                    style={{ left: scale.x(time) }}
                >
                    {major && <span className="kit-ruler-label">{format(time, step)}</span>}
                </div>
            ))}
            {span && onSpanEndChange && (
                <div
                    className="kit-ruler-handle"
                    style={{ left: scale.x(span.end) }}
                    aria-label="Drag to change the end"
                    data-tooltip="Drag to change the end"
                    onPointerDown={onHandle}
                />
            )}
        </div>
    );
};

type PlayheadProps = {
    /** The time, as a number or a signal; a signal moves it without re-rendering. */
    time: TimeInput;
    /** Its label in the ruler; none when not given. */
    format?: (time: number) => string;
    /** Keeps it in view as it moves, a page at a time, as while playing. */
    follow?: boolean;
};

/**
 * The current time as a line through ruler and lanes, with its label in the ruler.
 *
 * @param props - The time, its label, and whether the view follows it.
 * @returns The playhead.
 */
const Playhead = ({ time, format, follow }: PlayheadProps) => {
    const { scale, setView } = useTimeline();
    const line = useRef<HTMLDivElement>(null);
    const tag = useRef<HTMLSpanElement>(null);

    useTimeEffect(time, (t) => {
        const el = line.current;
        if (!el) return;
        const { start, end } = scale.view;
        if (follow && (t > end || t < start)) {
            const span = end - start;
            setView({ start: t - span * 0.05, end: t + span * 0.95 });
            return;
        }
        const x = scale.x(t);
        el.style.transform = `translateX(${Math.round(x)}px)`;
        el.style.visibility = x < -1 || x > scale.width + 1 ? 'hidden' : 'visible';
        if (tag.current && format) {
            // centred on the line, but kept inside the lanes at either end
            tag.current.textContent = format(t);
            const w = tag.current.offsetWidth;
            const left = Math.min(Math.max(x - w / 2, 0), scale.width - w);
            tag.current.style.transform = `translateX(${Math.round(left - x)}px)`;
        }
    });

    return (
        <div ref={line} className="kit-playhead" aria-hidden>
            {format && <span ref={tag} className="kit-playhead-label" />}
        </div>
    );
};

export { drag, Playhead, TimelineView, TimeRuler };
export type { Phase };
