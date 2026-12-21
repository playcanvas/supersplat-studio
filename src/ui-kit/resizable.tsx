import { useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

import { drag } from './timeline';

// A panel its user sizes: a handle along one edge drags it wider or taller, between a least and a
// most size, and the size it's left at is kept for the next visit when it has a storage key.

type Edge = 'left' | 'right' | 'top';

type ResizableProps = {
    /** The edge its handle is on: 'right' for a column on the left, 'left' for one on the right, 'top' for a dock. */
    edge: Edge;
    /** Its size before the user changes it, in px: a width, or a height for 'top'. */
    defaultSize: number;
    min: number;
    max: number;
    /** Where its size is kept between visits (local storage); not kept without one. */
    storageKey?: string;
    /** The handle's accessible name. */
    label: string;
    className?: string;
    children?: ReactNode;
};

const stored = (key: string | undefined) => {
    const value = key ? Number(localStorage.getItem(`kit-size:${key}`)) : NaN;
    return Number.isFinite(value) && value > 0 ? value : null;
};

/**
 * A panel sized by dragging its handle.
 *
 * @param props - Its handle's edge, its default, least and most sizes, where it's kept, and its contents.
 * @returns The panel.
 */
const Resizable = ({ edge, defaultSize, min, max, storageKey, label, className, children }: ResizableProps) => {
    const clamp = (size: number) => Math.round(Math.max(min, Math.min(max, size)));
    const [size, setSize] = useState(() => clamp(stored(storageKey) ?? defaultSize));
    const vertical = edge === 'top';
    // dragging toward the panel's far side grows it
    const sign = edge === 'right' ? 1 : -1;
    const resize = (next: number) => {
        const clamped = clamp(next);
        setSize(clamped);
        if (storageKey) localStorage.setItem(`kit-size:${storageKey}`, String(clamped));
    };

    const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const from = { at: vertical ? e.clientY : e.clientX, size };
        drag(e, (ev) => resize(from.size + sign * ((vertical ? ev.clientY : ev.clientX) - from.at)));
    };

    return (
        <div
            className={['kit-resizable', `edge-${edge}`, className].filter(Boolean).join(' ')}
            style={vertical ? { height: size } : { width: size }}
        >
            {children}
            <div
                className="kit-resizable-handle"
                role="separator"
                aria-orientation={vertical ? 'horizontal' : 'vertical'}
                aria-label={label}
                onPointerDown={onPointerDown}
            />
        </div>
    );
};

export { Resizable };
