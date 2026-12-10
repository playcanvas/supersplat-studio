import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { Icon } from './icon';
import { useTimeEffect } from './time-scale';
import type { TimeInput } from './time-scale';

// The timeline's transport, after the editor's controls row (timeline-panel.ts): 36x24 glyph
// buttons in the middle, to the start, the previous key and frame, play, the next frame and key,
// the end, then the time and loop; the owner's controls either side (an animation picker, key
// buttons, settings).

type StepUnit = 'frame' | 'key' | 'end';

type TransportProps = {
    playing: boolean;
    onPlayingChange: (playing: boolean) => void;
    /** A step back or on: a frame, to a key, or to the start or end. */
    onStep: (direction: -1 | 1, unit: StepUnit) => void;
    /** Which steps it offers; all when not given. */
    units?: StepUnit[];
    /** The current time, as a number or a signal (a signal updates the field without renders). */
    time: TimeInput;
    /** The time as shown, such as a frame number. */
    format: (time: number) => string;
    /** A typed time, or null when it isn't one; with onTimeChange, the field can be typed in. */
    parse?: (text: string) => number | null;
    onTimeChange?: (time: number) => void;
    loop?: boolean;
    onLoopChange?: (loop: boolean) => void;
    /** Why play or the steps can't be used now, shown as their tooltip; enabled when absent. */
    disabled?: { play?: string; step?: string };
    /** The owner's controls before the transport, such as an animation picker. */
    start?: ReactNode;
    /** The owner's controls after it, such as settings. */
    end?: ReactNode;
};

type TransportButtonProps = {
    icon: string;
    label: string;
    onClick: () => void;
    /** Shown as on, as Loop. */
    active?: boolean;
    /** On in the error colour, as auto-key's recording, which changes what edits do. */
    record?: boolean;
    /** Why it can't be used now. */
    disabled?: string;
};

/**
 * A 36x24 glyph button in a timeline's controls, as the editor's.
 *
 * @param props - Its icon, name, action, and whether it's on or can't be used.
 * @returns The button.
 */
const TransportButton = ({ icon, label, onClick, active, record, disabled }: TransportButtonProps) => (
    <button
        type="button"
        className={['kit-transport-button', active && 'active', record && 'record'].filter(Boolean).join(' ')}
        aria-label={label}
        aria-pressed={active}
        aria-disabled={disabled ? true : undefined}
        data-tooltip={disabled ?? label}
        onClick={disabled ? undefined : onClick}
    >
        <Icon name={icon} />
    </button>
);

/**
 * The time field: shows the time, followed without renders when it's a signal, and takes a typed
 * one on Enter or when left.
 */
const TimeField = ({
    time,
    format,
    parse,
    onTimeChange
}: Pick<TransportProps, 'time' | 'format' | 'parse' | 'onTimeChange'>) => {
    const ref = useRef<HTMLInputElement>(null);
    const current = useRef(0);
    useTimeEffect(time, (t) => {
        current.current = t;
        if (ref.current && document.activeElement !== ref.current) ref.current.value = format(t);
    });
    const editable = Boolean(parse && onTimeChange);
    const commit = () => {
        const el = ref.current;
        if (!el) return;
        const typed = parse?.(el.value.trim());
        if (typed !== null && typed !== undefined) onTimeChange?.(typed);
        else el.value = format(current.current);
    };
    return (
        <span className="kit-input kit-transport-time">
            <input
                ref={ref}
                type="text"
                aria-label="Time"
                readOnly={!editable}
                onBlur={editable ? commit : undefined}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                        e.currentTarget.value = format(current.current);
                        e.currentTarget.blur();
                    }
                }}
            />
        </span>
    );
};

/**
 * A timeline's transport: step and play buttons, the time, loop, and the owner's controls either
 * side.
 *
 * @param props - Playing, the time and its format, what the buttons do, and the owner's controls.
 * @returns The transport.
 */
const Transport = ({
    playing,
    onPlayingChange,
    onStep,
    units = ['frame', 'key', 'end'],
    time,
    format,
    parse,
    onTimeChange,
    loop,
    onLoopChange,
    disabled = {},
    start,
    end
}: TransportProps) => {
    const has = (unit: StepUnit) => units.includes(unit);
    const step = (direction: -1 | 1, unit: StepUnit) => () => onStep(direction, unit);
    return (
        <div className="kit-transport" role="toolbar" aria-label="Playback" data-tooltip-side="top">
            <div className="kit-transport-side">{start}</div>
            <div className="kit-transport-controls">
                {has('end') && (
                    <TransportButton
                        icon="transport-start"
                        label="To the start"
                        onClick={step(-1, 'end')}
                        disabled={disabled.step}
                    />
                )}
                {has('key') && (
                    <TransportButton
                        icon="transport-prev-key"
                        label="Previous key"
                        onClick={step(-1, 'key')}
                        disabled={disabled.step}
                    />
                )}
                {has('frame') && (
                    <TransportButton
                        icon="transport-prev-frame"
                        label="Previous frame"
                        onClick={step(-1, 'frame')}
                        disabled={disabled.step}
                    />
                )}
                <TransportButton
                    icon={playing ? 'transport-pause' : 'transport-play'}
                    label={playing ? 'Pause' : 'Play'}
                    onClick={() => onPlayingChange(!playing)}
                    disabled={disabled.play}
                />
                {has('frame') && (
                    <TransportButton
                        icon="transport-next-frame"
                        label="Next frame"
                        onClick={step(1, 'frame')}
                        disabled={disabled.step}
                    />
                )}
                {has('key') && (
                    <TransportButton
                        icon="transport-next-key"
                        label="Next key"
                        onClick={step(1, 'key')}
                        disabled={disabled.step}
                    />
                )}
                {has('end') && (
                    <TransportButton
                        icon="transport-end"
                        label="To the end"
                        onClick={step(1, 'end')}
                        disabled={disabled.step}
                    />
                )}
                <TimeField time={time} format={format} parse={parse} onTimeChange={onTimeChange} />
                {onLoopChange && (
                    <TransportButton icon="loop" label="Loop" active={loop} onClick={() => onLoopChange(!loop)} />
                )}
            </div>
            <div className="kit-transport-side end">{end}</div>
        </div>
    );
};

type TimelineShortcuts = {
    onTogglePlay: () => void;
    onStep: (direction: -1 | 1, unit: StepUnit) => void;
    /** The owner's own keys, by name with any modifiers first, as `Shift+Enter`. */
    commands?: Record<string, () => void>;
};

// a key a text field or list takes for itself
const typingIn = (target: EventTarget | null) =>
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && target.type !== 'checkbox' && target.type !== 'range') ||
    (target instanceof HTMLElement && target.isContentEditable);

/**
 * A timeline's keys, from anywhere on the page while it's mounted, after Blender's: Space plays and
 * pauses, ← → step a frame, ↑ ↓ go to the next or previous key, Home and End to the start and end;
 * and the owner's commands. Keys a focused control has handled, text fields, Enter on a button and
 * Ctrl, Cmd or Alt combinations are left alone.
 *
 * @param shortcuts - What the keys do.
 */
const useTimelineShortcuts = (shortcuts: TimelineShortcuts) => {
    const current = useRef(shortcuts);
    useEffect(() => {
        current.current = shortcuts;
    });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
            // Enter on a button presses it
            if (e.key === 'Enter' && e.target instanceof HTMLButtonElement) return;
            const { onTogglePlay, onStep, commands } = current.current;
            const name = `${e.shiftKey ? 'Shift+' : ''}${e.key}`;
            if (commands?.[name]) commands[name]();
            else if (e.key === ' ') onTogglePlay();
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') onStep(e.key === 'ArrowLeft' ? -1 : 1, 'frame');
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') onStep(e.key === 'ArrowDown' ? -1 : 1, 'key');
            else if (e.key === 'Home' || e.key === 'End') onStep(e.key === 'Home' ? -1 : 1, 'end');
            else return;
            e.preventDefault();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
};

export { Transport, TransportButton, useTimelineShortcuts };
export type { StepUnit };
