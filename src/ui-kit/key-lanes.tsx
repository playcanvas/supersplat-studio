import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent as ReactPointerEvent, ReactElement } from 'react';

import { ContextMenu } from './context-menu';
import type { ContextMenuItem } from './context-menu';
import { useTimeline } from './time-scale';
import { drag } from './timeline';
import { rowHeight } from './track-list';

// A timeline's key lanes (a dope sheet), after the old Studio's strip and Blender's: a lane per
// row, a key where each row is keyed. Click selects, Ctrl or Cmd toggles, a drag on empty lane
// draws a box; dragging keys moves them (Shift copies, Alt doesn't snap, Escape cancels) with
// ghosts where they'd land; the keyboard deletes, copies, pastes and nudges. Every edit is
// reported: what keys there are, where a drag may land and what it does are the owner's.

type KeyShape = 'diamond' | 'cut-out' | 'cut-in' | 'summary';

type TimelineKey = {
    id: string;
    /** The row it's on: a TrackRow's key. */
    row: string;
    time: number;
    /** A diamond; the two halves of a cut, the key ending a shot and the one starting the next; or a summary. */
    shape?: KeyShape;
    tone?: 'muted';
    /** Shown but not selectable, as the repeats of a looping track. */
    locked?: boolean;
    /** For a summary key: the keys it stands for, selected and dragged with it. */
    members?: string[];
    /** Its accessible name. */
    label?: string;
};

/** A span on a row, behind its keys, as a track's own length. */
type LaneRange = { row: string; start: number; end: number; kind?: string };

/** A drag of keys: which, by how much time, and whether it copies them. */
type KeyDrag = { ids: string[]; delta: number; copy: boolean };

/** What a right-click is on: keys (selected first), or a place on a row. */
type LanesMenuTarget = { keys: string[] } | { row: string; time: number };

type KeyLanesProps = {
    /** The rows, in the track list's order, with its heights. */
    rows: { key: string; height?: number }[];
    keys: TimelineKey[];
    ranges?: LaneRange[];
    /** The selected keys' ids. */
    selection: ReadonlySet<string>;
    onSelectionChange: (ids: string[]) => void;
    /** The row shown as current, as the track list's selection. */
    activeRow?: string | null;
    /** Where a dragged key, or a double-clicked time, lands, such as the nearest frame; Alt skips it. */
    snap?: (time: number) => number;
    /**
     * Where a drag may land: its delta, corrected, and the keys it would land on (drawn in the error
     * tone), or null where it can't go.
     */
    constrainDrag?: (drag: KeyDrag) => { delta: number; collisions?: string[] } | null;
    /** A drag let go, or a nudge. */
    onDrop: (drag: KeyDrag) => void;
    onDelete?: (ids: string[]) => void;
    onCopy?: (ids: string[]) => void;
    onCut?: (ids: string[]) => void;
    onPaste?: () => void;
    onDuplicate?: (ids: string[]) => void;
    onKeyDoubleClick?: (id: string) => void;
    onLaneDoubleClick?: (row: string, time: number) => void;
    /** The arrow keys move the selection by this much (ten times with Shift); off when not given. */
    nudgeStep?: number;
    /** The right-click menu's rows for what it's on; null is a separator. */
    contextMenu?: (target: LanesMenuTarget) => (ContextMenuItem | null)[];
    /** Its accessible name. */
    label: string;
};

type Preview = KeyDrag & { collisions: Set<string>; blocked: boolean };
type Box = { x0: number; y0: number; x1: number; y1: number };

// the distance a press may move and still be a click
const THRESHOLD = 3;

const idsOf = (key: TimelineKey) => key.members ?? [key.id];

/**
 * A timeline's key lanes, laid out by the timeline's scale.
 *
 * @param props - The rows and keys, the selection, and what each gesture does.
 * @returns The lanes.
 */
const KeyLanes = ({
    rows,
    keys,
    ranges = [],
    selection,
    onSelectionChange,
    activeRow,
    snap,
    constrainDrag,
    onDrop,
    onDelete,
    onCopy,
    onCut,
    onPaste,
    onDuplicate,
    onKeyDoubleClick,
    onLaneDoubleClick,
    nudgeStep,
    contextMenu,
    label
}: KeyLanesProps) => {
    const { scale } = useTimeline();
    const root = useRef<HTMLDivElement>(null);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [box, setBox] = useState<Box | null>(null);
    const [menu, setMenu] = useState<(ContextMenuItem | null)[]>([]);

    const byRow = useMemo(() => {
        const map = new Map<string, TimelineKey[]>();
        for (const key of keys) map.set(key.row, [...(map.get(key.row) ?? []), key]);
        return map;
    }, [keys]);
    const rangesByRow = useMemo(() => {
        const map = new Map<string, LaneRange[]>();
        for (const range of ranges) map.set(range.row, [...(map.get(range.row) ?? []), range]);
        return map;
    }, [ranges]);
    // each row's top and bottom in px
    const bands = useMemo(
        () =>
            rows.reduce<{ key: string; top: number; bottom: number }[]>((list, row) => {
                const top = list.length ? list[list.length - 1].bottom : 0;
                return [...list, { key: row.key, top, bottom: top + rowHeight(row) }];
            }, []),
        [rows]
    );

    const isSelected = (key: TimelineKey) => idsOf(key).every((id) => selection.has(id));
    const selectable = () => keys.filter((k) => !k.locked && !k.members).map((k) => k.id);
    const local = (e: { clientX: number; clientY: number }) => {
        const rect = root.current?.getBoundingClientRect();
        return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) };
    };
    const rowAt = (y: number) => bands.find((b) => y >= b.top && y < b.bottom)?.key ?? null;

    /** What a drag would do, through the owner's rules. */
    const constrain = (dragged: KeyDrag): Preview => {
        const result = constrainDrag ? constrainDrag(dragged) : { delta: dragged.delta };
        return result
            ? { ...dragged, delta: result.delta, collisions: new Set(result.collisions), blocked: false }
            : { ...dragged, collisions: new Set(), blocked: true };
    };

    const onKeyPointerDown = (e: ReactPointerEvent<HTMLDivElement>, key: TimelineKey) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        root.current?.focus({ preventScroll: true });
        const own = idsOf(key);
        const wasSelected = isSelected(key);
        if (e.ctrlKey || e.metaKey) {
            onSelectionChange(
                wasSelected ? [...selection].filter((id) => !own.includes(id)) : [...new Set([...selection, ...own])]
            );
            return;
        }
        const ids = wasSelected || e.shiftKey ? [...new Set([...selection, ...own])] : own;
        if (!wasSelected) onSelectionChange(ids);

        const anchor = key.time;
        const x0 = e.clientX;
        let moved = false;
        let last: Preview | null = null;
        const stop = drag(e, (ev, phase) => {
            if (phase === 'start') return;
            if (phase === 'end') {
                window.removeEventListener('keydown', onEscape, true);
                setPreview(null);
                if (moved && last && !last.blocked && last.delta !== 0) {
                    onDrop({ ids: last.ids, delta: last.delta, copy: last.copy });
                } else if (!moved && wasSelected && !ev.shiftKey) {
                    onSelectionChange(own);
                }
                return;
            }
            if (!moved && Math.abs(ev.clientX - x0) < THRESHOLD) return;
            moved = true;
            const raw = anchor + (ev.clientX - x0) / scale.pxPerUnit;
            const time = snap && !ev.altKey ? snap(raw) : raw;
            last = constrain({ ids, delta: time - anchor, copy: ev.shiftKey });
            setPreview(last);
        });
        const onEscape = (ev: globalThis.KeyboardEvent) => {
            if (ev.key !== 'Escape') return;
            ev.preventDefault();
            ev.stopPropagation();
            stop();
            window.removeEventListener('keydown', onEscape, true);
            setPreview(null);
        };
        window.addEventListener('keydown', onEscape, true);
    };

    const onLanePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        root.current?.focus({ preventScroll: true });
        const additive = e.ctrlKey || e.metaKey || e.shiftKey;
        const base = additive ? [...selection] : [];
        const from = local(e);
        let moved = false;
        drag(e, (ev, phase) => {
            if (phase === 'start') return;
            const to = local(ev);
            if (phase === 'end') {
                setBox(null);
                if (!moved && !additive && selection.size) onSelectionChange([]);
                return;
            }
            if (!moved && Math.hypot(to.x - from.x, to.y - from.y) < THRESHOLD) return;
            moved = true;
            const next = { x0: from.x, y0: from.y, x1: to.x, y1: to.y };
            setBox(next);
            const [left, right] = [Math.min(next.x0, next.x1), Math.max(next.x0, next.x1)];
            const [top, bottom] = [Math.min(next.y0, next.y1), Math.max(next.y0, next.y1)];
            const hit = new Set(base);
            for (const band of bands) {
                if (band.bottom <= top || band.top >= bottom) continue;
                for (const key of byRow.get(band.key) ?? []) {
                    const x = scale.x(key.time);
                    if (!key.locked && x >= left && x <= right) for (const id of idsOf(key)) hit.add(id);
                }
            }
            onSelectionChange([...hit]);
        });
    };

    const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
        const target = (e.target as HTMLElement).closest<HTMLElement>('[data-key-id]');
        if (target) {
            onKeyDoubleClick?.(target.dataset.keyId!);
            return;
        }
        const { x, y } = local(e);
        const row = rowAt(y);
        if (row && onLaneDoubleClick) {
            const time = scale.time(x);
            onLaneDoubleClick(row, snap && !e.altKey ? snap(time) : time);
        }
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const ids = [...selection];
        const mod = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        if ((e.key === 'Delete' || e.key === 'Backspace') && ids.length && onDelete) onDelete(ids);
        else if (mod && key === 'a') onSelectionChange(selectable());
        else if (mod && key === 'c' && ids.length && onCopy) onCopy(ids);
        else if (mod && key === 'x' && ids.length && onCut) onCut(ids);
        else if (mod && key === 'v' && onPaste) onPaste();
        else if (mod && key === 'd' && ids.length && onDuplicate) onDuplicate(ids);
        else if (e.key === 'Escape' && ids.length) onSelectionChange([]);
        else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && nudgeStep && ids.length) {
            const step = nudgeStep * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowLeft' ? -1 : 1);
            const nudge = constrain({ ids, delta: step, copy: false });
            if (!nudge.blocked && nudge.delta !== 0) onDrop({ ids, delta: nudge.delta, copy: false });
        } else return;
        e.preventDefault();
    };

    const onContextMenu = (e: MouseEvent<HTMLElement>) => {
        if (!contextMenu) return;
        const target = (e.target as HTMLElement).closest<HTMLElement>('[data-key-id]');
        const key = target && keys.find((k) => k.id === target.dataset.keyId);
        let items: (ContextMenuItem | null)[];
        if (key) {
            const own = idsOf(key);
            const ids = isSelected(key) ? [...new Set([...selection, ...own])] : own;
            if (!isSelected(key)) onSelectionChange(own);
            items = contextMenu({ keys: ids });
        } else {
            const { x, y } = local(e);
            const row = rowAt(y);
            items = row ? contextMenu({ row, time: snap ? snap(scale.time(x)) : scale.time(x) }) : [];
        }
        if (!items.length) {
            e.preventDefault();
            return;
        }
        setMenu(items);
    };

    // where dragged keys would land: each dragged key, and each summary whose keys all go
    const dragged = preview ? new Set(preview.ids) : null;
    const ghostsOf = (row: string) =>
        preview && dragged
            ? (byRow.get(row) ?? []).filter((k) => !k.locked && idsOf(k).every((id) => dragged.has(id)))
            : [];

    const keyClass = (key: TimelineKey, extra?: string | false) =>
        [
            'kit-key',
            key.shape ?? 'diamond',
            key.tone,
            key.locked && 'locked',
            !key.locked && isSelected(key) && 'selected',
            extra
        ]
            .filter(Boolean)
            .join(' ');

    const lanes = (
        // the lanes take the keys for their keys: Delete, the clipboard, Escape and the arrows
        <div
            ref={root}
            className={['kit-lanes', preview?.blocked && 'blocked', preview?.copy && 'copying']
                .filter(Boolean)
                .join(' ')}
            role="listbox"
            aria-label={label}
            aria-multiselectable
            tabIndex={0}
            onPointerDown={onLanePointerDown}
            onDoubleClick={onDoubleClick}
            onKeyDown={onKeyDown}
            onContextMenu={onContextMenu}
        >
            {rows.map((row) => (
                <div
                    key={row.key}
                    className={row.key === activeRow ? 'kit-lane active' : 'kit-lane'}
                    style={{ height: rowHeight(row) }}
                    data-row={row.key}
                >
                    {(rangesByRow.get(row.key) ?? []).map((range, i) => (
                        <div
                            key={i}
                            className="kit-lane-range"
                            data-kind={range.kind}
                            style={{ left: scale.x(range.start), width: scale.x(range.end) - scale.x(range.start) }}
                        />
                    ))}
                    {(byRow.get(row.key) ?? []).map((key) => (
                        <div
                            key={key.id}
                            role="option"
                            aria-selected={!key.locked && isSelected(key)}
                            aria-label={key.label}
                            aria-disabled={key.locked || undefined}
                            data-key-id={key.id}
                            className={keyClass(
                                key,
                                [
                                    preview && !preview.copy && dragged?.has(idsOf(key)[0]) && 'moving',
                                    preview?.collisions.has(key.id) && 'collides'
                                ]
                                    .filter(Boolean)
                                    .join(' ')
                            )}
                            style={{ left: scale.x(key.time) }}
                            onPointerDown={key.locked ? undefined : (e) => onKeyPointerDown(e, key)}
                        />
                    ))}
                    {ghostsOf(row.key).map((key) => (
                        <div
                            key={`ghost-${key.id}`}
                            className={keyClass(key, preview?.blocked ? 'ghost blocked' : 'ghost')}
                            style={{ left: scale.x(key.time + (preview?.delta ?? 0)) }}
                            aria-hidden
                        />
                    ))}
                </div>
            ))}
            {box && (
                <div
                    className="kit-lanes-box"
                    style={{
                        left: Math.min(box.x0, box.x1),
                        top: Math.min(box.y0, box.y1),
                        width: Math.abs(box.x1 - box.x0),
                        height: Math.abs(box.y1 - box.y0)
                    }}
                />
            )}
        </div>
    );

    return contextMenu ? <ContextMenu items={menu}>{lanes as ReactElement}</ContextMenu> : lanes;
};

export { KeyLanes };
export type { KeyDrag, KeyShape, LaneRange, LanesMenuTarget, TimelineKey };
