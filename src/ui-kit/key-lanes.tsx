import { useMemo, useRef, useState } from 'react';
import type {
    DragEvent,
    KeyboardEvent,
    MouseEvent,
    PointerEvent as ReactPointerEvent,
    ReactElement
} from 'react';

import { ContextMenu } from './context-menu';
import type { ContextMenuItem } from './context-menu';
import { useTimeline } from './time-scale';
import { drag } from './timeline';
import { rowHeight } from './track-list';

// A timeline's key lanes (a dope sheet), after the old Studio's strip and Blender's: a lane per
// row, a key where each row is keyed. Click selects, Ctrl or Cmd toggles, a drag on empty lane
// draws a box; dragging keys moves them (Shift copies, Alt doesn't snap, Escape cancels) with
// ghosts where they'd land; the keyboard deletes, copies, pastes and nudges. A row may hold clips
// instead, bars as in a sequencer's NLA: dragging one moves it, its edges trim it (Shift
// stretches), with a ghost where it would land; a clip dragged in from elsewhere (a splat from the
// scene) shows where it would land too. Every edit is reported: what keys and clips there are,
// where a drag may land and what it does are the owner's.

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

/** A span on a row drawn as a bar, moved by its body and trimmed or stretched by its edges. */
type TimelineClip = {
    id: string;
    /** The row it's on: a TrackRow's key. */
    row: string;
    start: number;
    end: number;
    /** Its text, and accessible name. */
    label?: string;
    /** Its tooltip. */
    title?: string;
    /** Drawn as playing backwards. */
    reversed?: boolean;
    /** Shown but not selectable, as the repeats of a looping track. */
    locked?: boolean;
    /** What kind of clip it is, for its owner's styles and tests: `data-kind`. */
    kind?: string;
};

/**
 * A drag of a clip: its body to start at `time`, or an edge to `time`; with Shift an edge
 * stretches it rather than trimming.
 */
type ClipDrag = { id: string; edge: 'move' | 'start' | 'end'; stretch: boolean; time: number };

/** What a right-click is on: keys (selected first), a clip, or a place on a row. */
type LanesMenuTarget = { keys: string[] } | { clip: string; time: number } | { row: string; time: number };

type KeyLanesProps = {
    /** The rows, in the track list's order, with its heights. */
    rows: { key: string; height?: number; note?: string }[];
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
    /** Clips, selected with the keys, by id. */
    clips?: TimelineClip[];
    /** Where a clip drag lands, or null where it can't go. */
    constrainClip?: (drag: ClipDrag) => { start: number; end: number } | null;
    /** A clip drag let go. */
    onClipDrop?: (drag: ClipDrag) => void;
    /** Delete pressed with clips selected. */
    onClipDelete?: (ids: string[]) => void;
    /** A clip being dragged in from elsewhere (a splat from the scene, say); null while none is. */
    incoming?: { label?: string } | null;
    /**
     * Where the incoming clip would land let go at a time over a row (null below the rows), or
     * null where it can't. The pointer is where it starts.
     */
    placeIncoming?: (row: string | null, time: number) => { row: string; start: number; end: number } | null;
    /** The incoming clip let go where it can land. */
    onIncomingDrop?: (row: string | null, time: number) => void;
    /** Its accessible name. */
    label: string;
};

type Preview = KeyDrag & { collisions: Set<string>; blocked: boolean };
type ClipPreview = { drag: ClipDrag; landing: { start: number; end: number } | null };
type Arrival = { landing: { row: string; start: number; end: number } | null };
type Box = { x0: number; y0: number; x1: number; y1: number };

// the distance a press may move and still be a click
const THRESHOLD = 3;

const idsOf = (key: TimelineKey) => key.members ?? [key.id];

const NO_CLIPS: TimelineClip[] = [];

// Escape cancels a drag: stops it and clears what it showed. Returns what removes the listener
const escapeCancels = (stop: () => void, clear: () => void) => {
    const onEscape = (ev: globalThis.KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        stop();
        window.removeEventListener('keydown', onEscape, true);
        clear();
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
};

// where a dragged clip would land: outlined there, or where it is in the error tone when it can't go
const ClipGhost = ({ preview, clip }: { preview: ClipPreview; clip: TimelineClip }) => {
    const { scale } = useTimeline();
    const { start, end } = preview.landing ?? clip;
    return (
        <div
            className={preview.landing ? 'kit-clip ghost' : 'kit-clip ghost blocked'}
            style={{ left: scale.x(start), width: scale.x(end) - scale.x(start) }}
            aria-hidden
        />
    );
};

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
    clips = NO_CLIPS,
    constrainClip,
    onClipDrop,
    onClipDelete,
    incoming,
    placeIncoming,
    onIncomingDrop,
    label
}: KeyLanesProps) => {
    const { scale } = useTimeline();
    const root = useRef<HTMLDivElement>(null);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [clipPreview, setClipPreview] = useState<ClipPreview | null>(null);
    const [arrival, setArrival] = useState<Arrival | null>(null);
    // where an incoming clip would land, while one is coming
    const arriving = incoming ? arrival : null;
    const [box, setBox] = useState<Box | null>(null);
    const [menu, setMenu] = useState<(ContextMenuItem | null)[]>([]);

    const byRow = useMemo(() => {
        const map = new Map<string, TimelineKey[]>();
        for (const key of keys) map.set(key.row, [...(map.get(key.row) ?? []), key]);
        return map;
    }, [keys]);
    const clipsByRow = useMemo(() => {
        const map = new Map<string, TimelineClip[]>();
        for (const clip of clips) map.set(clip.row, [...(map.get(clip.row) ?? []), clip]);
        return map;
    }, [clips]);
    const clipIds = useMemo(() => new Set(clips.map((c) => c.id)), [clips]);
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
    const selectable = () => [
        ...keys.filter((k) => !k.locked && !k.members).map((k) => k.id),
        ...clips.filter((c) => !c.locked).map((c) => c.id)
    ];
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
                release();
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
        const release = escapeCancels(stop, () => setPreview(null));
    };

    // a clip pressed: its body, or an edge
    const onClipPointerDown = (e: ReactPointerEvent<HTMLElement>, clip: TimelineClip, edge: ClipDrag['edge']) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        root.current?.focus({ preventScroll: true });
        const wasSelected = selection.has(clip.id);
        if (e.ctrlKey || e.metaKey) {
            onSelectionChange(
                wasSelected ? [...selection].filter((id) => id !== clip.id) : [...selection, clip.id]
            );
            return;
        }
        if (!wasSelected) onSelectionChange(e.shiftKey ? [...selection, clip.id] : [clip.id]);

        const anchor = edge === 'end' ? clip.end : clip.start;
        const length = clip.end - clip.start;
        const x0 = e.clientX;
        let moved = false;
        let last: ClipPreview | null = null;
        const stop = drag(e, (ev, phase) => {
            if (phase === 'start') return;
            if (phase === 'end') {
                release();
                setClipPreview(null);
                // a drag that lands where the clip is changes nothing
                const landing = last?.landing;
                const changed = landing && (landing.start !== clip.start || landing.end !== clip.end);
                if (moved && last && changed) onClipDrop?.(last.drag);
                else if (!moved && wasSelected && !ev.shiftKey) onSelectionChange([clip.id]);
                return;
            }
            if (!moved && Math.abs(ev.clientX - x0) < THRESHOLD) return;
            moved = true;
            const raw = anchor + (ev.clientX - x0) / scale.pxPerUnit;
            const time = snap && !ev.altKey ? snap(raw) : raw;
            const dragged: ClipDrag = { id: clip.id, edge, stretch: edge !== 'move' && ev.shiftKey, time };
            const free =
                edge === 'move'
                    ? { start: time, end: time + length }
                    : edge === 'start'
                      ? { start: time, end: clip.end }
                      : { start: clip.start, end: time };
            last = { drag: dragged, landing: constrainClip ? constrainClip(dragged) : free };
            setClipPreview(last);
        });
        const release = escapeCancels(stop, () => setClipPreview(null));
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
                for (const clip of clipsByRow.get(band.key) ?? []) {
                    if (!clip.locked && scale.x(clip.end) >= left && scale.x(clip.start) <= right) hit.add(clip.id);
                }
            }
            onSelectionChange([...hit]);
        });
    };

    // an incoming clip over the lanes: the row and time under the pointer, and where it lands
    const arrivalAt = (e: DragEvent<HTMLDivElement>) => {
        const { x, y } = local(e);
        const raw = scale.time(x);
        return { row: rowAt(y), time: snap && !e.altKey ? snap(raw) : raw };
    };
    const onDragOver = (e: DragEvent<HTMLDivElement>) => {
        if (!incoming) return;
        e.preventDefault();
        e.stopPropagation();
        const { row, time } = arrivalAt(e);
        const landing = placeIncoming?.(row, time) ?? null;
        e.dataTransfer.dropEffect = landing ? 'move' : 'none';
        const same =
            arrival?.landing === landing ||
            (arrival?.landing && landing && JSON.stringify(arrival.landing) === JSON.stringify(landing));
        if (!arrival || !same) setArrival({ landing });
    };
    // left only once outside the lanes: crossing into a lane or a key leaves the one before
    const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
        const r = root.current?.getBoundingClientRect();
        const inside = r && e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom;
        if (!inside) setArrival(null);
    };
    const onDropIn = (e: DragEvent<HTMLDivElement>) => {
        if (!incoming) return;
        e.preventDefault();
        e.stopPropagation();
        setArrival(null);
        const { row, time } = arrivalAt(e);
        if (placeIncoming?.(row, time)) onIncomingDrop?.(row, time);
    };

    const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
        if ((e.target as HTMLElement).closest('[data-clip-id]')) return;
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
        // the clipboard, duplicating and nudging are for keys; Delete is for both
        const ids = [...selection].filter((id) => !clipIds.has(id));
        const chosenClips = [...selection].filter((id) => clipIds.has(id));
        const mod = e.ctrlKey || e.metaKey;
        const key = e.key.toLowerCase();
        if ((e.key === 'Delete' || e.key === 'Backspace') && (ids.length || chosenClips.length)) {
            if (ids.length) onDelete?.(ids);
            if (chosenClips.length) onClipDelete?.(chosenClips);
        } else if (mod && key === 'a') onSelectionChange(selectable());
        else if (mod && key === 'c' && ids.length && onCopy) onCopy(ids);
        else if (mod && key === 'x' && ids.length && onCut) onCut(ids);
        else if (mod && key === 'v' && onPaste) onPaste();
        else if (mod && key === 'd' && ids.length && onDuplicate) onDuplicate(ids);
        else if (e.key === 'Escape' && selection.size) onSelectionChange([]);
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
        const clip = (e.target as HTMLElement).closest<HTMLElement>('[data-clip-id]')?.dataset.clipId;
        const { x } = local(e);
        let items: (ContextMenuItem | null)[];
        if (clip) {
            if (!selection.has(clip)) onSelectionChange([clip]);
            items = contextMenu({ clip, time: snap ? snap(scale.time(x)) : scale.time(x) });
        } else if (key) {
            const own = idsOf(key);
            const ids = isSelected(key) ? [...new Set([...selection, ...own])] : own;
            if (!isSelected(key)) onSelectionChange(own);
            items = contextMenu({ keys: ids });
        } else {
            const row = rowAt(local(e).y);
            items = row ? contextMenu({ row, time: snap ? snap(scale.time(x)) : scale.time(x) }) : [];
        }
        if (!items.length) {
            e.preventDefault();
            return;
        }
        setMenu(items);
    };

    // the clip being dragged, drawn again where it would land
    const dragging = clipPreview && clips.find((c) => c.id === clipPreview.drag.id);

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
            className={[
                'kit-lanes',
                (preview?.blocked || (clipPreview && !clipPreview.landing) || (arriving && !arriving.landing)) &&
                    'blocked',
                preview?.copy && 'copying'
            ]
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
            onDragEnter={onDragOver}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDropIn}
        >
            {rows.map((row) => (
                <div
                    key={row.key}
                    className={row.key === activeRow ? 'kit-lane active' : 'kit-lane'}
                    style={{ height: rowHeight(row) }}
                    data-row={row.key}
                >
                    {row.note && <span className="kit-lane-note">{row.note}</span>}
                    {(rangesByRow.get(row.key) ?? []).map((range, i) => (
                        <div
                            key={i}
                            className="kit-lane-range"
                            data-kind={range.kind}
                            style={{ left: scale.x(range.start), width: scale.x(range.end) - scale.x(range.start) }}
                        />
                    ))}
                    {(clipsByRow.get(row.key) ?? []).map((clip) => (
                        <div
                            key={clip.id}
                            role="option"
                            aria-selected={!clip.locked && selection.has(clip.id)}
                            aria-label={clip.label}
                            aria-disabled={clip.locked || undefined}
                            data-clip-id={clip.id}
                            data-kind={clip.kind}
                            title={clip.title}
                            className={[
                                'kit-clip',
                                clip.reversed && 'reversed',
                                clip.locked && 'locked',
                                !clip.locked && selection.has(clip.id) && 'selected',
                                clipPreview?.drag.id === clip.id && 'moving'
                            ]
                                .filter(Boolean)
                                .join(' ')}
                            style={{ left: scale.x(clip.start), width: scale.x(clip.end) - scale.x(clip.start) }}
                            onPointerDown={clip.locked ? undefined : (e) => onClipPointerDown(e, clip, 'move')}
                        >
                            <span className="kit-clip-label">{clip.label}</span>
                            {!clip.locked && (
                                <>
                                    <span
                                        className="kit-clip-edge start"
                                        onPointerDown={(e) => onClipPointerDown(e, clip, 'start')}
                                    />
                                    <span
                                        className="kit-clip-edge end"
                                        onPointerDown={(e) => onClipPointerDown(e, clip, 'end')}
                                    />
                                </>
                            )}
                        </div>
                    ))}
                    {clipPreview && dragging?.row === row.key && <ClipGhost preview={clipPreview} clip={dragging} />}
                    {arriving?.landing?.row === row.key && (
                        <div
                            className="kit-clip ghost"
                            style={{
                                left: scale.x(arriving.landing.start),
                                width: scale.x(arriving.landing.end) - scale.x(arriving.landing.start)
                            }}
                            aria-hidden
                        >
                            <span className="kit-clip-label">{incoming?.label}</span>
                        </div>
                    )}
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
export type { ClipDrag, KeyDrag, KeyShape, LaneRange, LanesMenuTarget, TimelineClip, TimelineKey };
