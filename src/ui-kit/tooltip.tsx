import { useEffect, useRef, useState } from 'react';

// The editor's tooltips (tooltips.ts): one shared tooltip for the whole app. An element with a
// `data-tooltip` shows it 250ms after the pointer arrives; moving to another while one is up shows
// the new one at once; it goes 250ms after the pointer leaves. It sits 10px off the side the
// nearest `data-tooltip-side` names (bottom when none), kept on screen. A tooltip with a line
// break shows its first line as a white title over the rest.

type Side = 'top' | 'bottom' | 'left' | 'right';

type Shown = { text: string; side: Side; rect: DOMRect };

const DELAY = 250;
const GAP = 10;
const EDGE = 12;

const sideOf = (el: Element): Side => {
    const side = el.closest('[data-tooltip-side]')?.getAttribute('data-tooltip-side');
    return side === 'top' || side === 'left' || side === 'right' ? side : 'bottom';
};

/**
 * The shared tooltip: mount it once, near the app's root.
 *
 * @returns The tooltip, while one shows.
 */
const Tooltips = () => {
    const [shown, setShown] = useState<Shown | null>(null);
    const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
    const tip = useRef<HTMLDivElement>(null);

    useEffect(() => {
        let target: Element | null = null;
        let timer = 0;
        let up = false;
        const show = (el: Element) => {
            const text = el.getAttribute('data-tooltip');
            if (!text) return;
            up = true;
            setShown({ text, side: sideOf(el), rect: el.getBoundingClientRect() });
        };
        const hide = () => {
            up = false;
            setShown(null);
        };
        const onOver = (e: PointerEvent) => {
            const el = (e.target as Element | null)?.closest?.('[data-tooltip]') ?? null;
            if (el === target) return;
            target = el;
            clearTimeout(timer);
            if (!el) {
                timer = window.setTimeout(hide, DELAY);
            } else if (up) {
                show(el);
            } else {
                timer = window.setTimeout(() => show(el), DELAY);
            }
        };
        // a press acts on the control, so its tooltip goes
        const onDown = () => {
            clearTimeout(timer);
            target = null;
            hide();
        };
        const onLeave = () => {
            clearTimeout(timer);
            target = null;
            timer = window.setTimeout(hide, DELAY);
        };
        document.addEventListener('pointerover', onOver);
        document.addEventListener('pointerdown', onDown, true);
        document.documentElement.addEventListener('pointerleave', onLeave);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('pointerover', onOver);
            document.removeEventListener('pointerdown', onDown, true);
            document.documentElement.removeEventListener('pointerleave', onLeave);
        };
    }, []);

    // placed once it has a size: centred on the target's side, then kept inside the window
    useEffect(() => {
        const el = tip.current;
        if (!shown || !el) {
            setPlace(null);
            return;
        }
        const { rect, side } = shown;
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        let left =
            side === 'left'
                ? rect.left - GAP - w
                : side === 'right'
                  ? rect.right + GAP
                  : rect.left + rect.width / 2 - w / 2;
        let top =
            side === 'top'
                ? rect.top - GAP - h
                : side === 'bottom'
                  ? rect.bottom + GAP
                  : rect.top + rect.height / 2 - h / 2;
        left = Math.min(Math.max(EDGE, left), window.innerWidth - EDGE - w);
        top = Math.min(Math.max(EDGE, top), window.innerHeight - EDGE - h);
        setPlace({ left, top });
    }, [shown]);

    if (!shown) return null;
    const lines = shown.text.split('\n');
    return (
        <div
            ref={tip}
            role="tooltip"
            className="kit-tooltip"
            style={place ? { left: place.left, top: place.top } : { left: 0, top: 0, visibility: 'hidden' }}
        >
            {lines.length > 1 ? (
                <>
                    <div className="kit-tooltip-title">{lines[0]}</div>
                    <div className="kit-tooltip-body">{lines.slice(1).join('\n')}</div>
                </>
            ) : (
                <div className="kit-tooltip-body">{shown.text}</div>
            )}
        </div>
    );
};

export { Tooltips };
