import { useEffect, useRef } from 'react';
import type { KeyboardEvent, ReactElement, ReactNode } from 'react';

import { Icon } from './icon';
import { KeyButton } from './key-button';
import type { KeyState } from './key-button';

// A timeline's track list, beside its key lanes: the scene tree's look (chevrons, guide lines,
// icons, the selected row darker with an accent edge) in rows as tall as their lanes, each with a
// key diamond and the owner's buttons at its end. What the rows are and what the diamond does are
// the owner's; rows aren't renamed or reordered here (their names come from what they animate).

/** The height of a track row when it doesn't give its own, in px. */
const TRACK_ROW_HEIGHT = 24;

type TrackRow = {
    key: string;
    depth: number;
    label: string;
    /** A kit icon's name, or any element. */
    icon?: string | ReactNode;
    /** What kind of row it is, for its owner's styles and tests: `data-kind`. */
    kind?: string;
    /** Has rows under it, so a chevron opens and closes it. */
    branch?: boolean;
    open?: boolean;
    /** Its height in px, the same as its lane's; TRACK_ROW_HEIGHT when not given. */
    height?: number;
    /** A key diamond at its end, in this state. */
    keyState?: KeyState;
    /** The diamond's tooltip, as what a click does. */
    keyTitle?: string;
    /** Marked as a row with something wrong, as a track the viewer can't play yet; `title` says what. */
    tone?: 'warning' | 'error';
    /** Its tooltip. */
    title?: string;
    /** The owner's buttons at its end, such as mute. */
    actions?: ReactNode;
    /** Shown dimmed, as a track that's muted. */
    dimmed?: boolean;
    /** A note in its lane, as why it has no keys yet. */
    note?: string;
};

type TrackListProps = {
    rows: TrackRow[];
    /** The selected row's key. */
    selected: string | null;
    /** Its accessible name. */
    label: string;
    onSelect: (key: string) => void;
    onToggle: (key: string, open: boolean) => void;
    /** A row's diamond clicked. */
    onKeyClick?: (key: string) => void;
    /** Delete or Backspace on the selected row. */
    onDelete?: (key: string) => void;
    /** Wraps a row, as in a context menu. */
    wrapRow?: (row: TrackRow, element: ReactElement) => ReactElement;
    className?: string;
};

const LEVEL = 16;

/** A row's height in px. */
const rowHeight = (row: { height?: number }) => row.height ?? TRACK_ROW_HEIGHT;

/**
 * The rows of a timeline: click selects, the chevron opens and closes, the arrow keys move through
 * them and open and close rows, Delete removes, the diamond keys.
 *
 * @param props - The rows, the selection, and what happens on each action.
 * @returns The list.
 */
const TrackList = ({
    rows,
    selected,
    label,
    onSelect,
    onToggle,
    onKeyClick,
    onDelete,
    wrapRow,
    className
}: TrackListProps) => {
    const list = useRef<HTMLDivElement>(null);
    const index = rows.findIndex((r) => r.key === selected);

    useEffect(() => {
        const key = rows[index]?.key;
        if (key) list.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
        // only when the selection moves
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [index]);

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        const row = rows[index];
        const go = (i: number) => rows[i] && onSelect(rows[i].key);
        switch (e.key) {
            case 'ArrowDown':
                go(Math.min(rows.length - 1, index + 1));
                break;
            case 'ArrowUp':
                go(Math.max(0, index - 1));
                break;
            case 'ArrowRight':
                if (row?.branch && !row.open) onToggle(row.key, true);
                else if (row?.branch) go(index + 1);
                break;
            case 'ArrowLeft':
                if (row?.branch && row.open) {
                    onToggle(row.key, false);
                } else if (row) {
                    for (let i = index - 1; i >= 0; i--) {
                        if (rows[i].depth < row.depth) {
                            go(i);
                            break;
                        }
                    }
                }
                break;
            case 'Delete':
            case 'Backspace':
                if (!row || !onDelete) return;
                onDelete(row.key);
                break;
            default:
                return;
        }
        e.preventDefault();
    };

    const rowView = (row: TrackRow) => {
        const isSelected = row.key === selected;
        const element = (
            // the list, which has the focus, takes the keys for its rows (aria-activedescendant)
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events
            <div
                key={row.key}
                id={`track-${row.key}`}
                role="treeitem"
                tabIndex={-1}
                aria-selected={isSelected}
                aria-expanded={row.branch ? !!row.open : undefined}
                aria-level={row.depth + 1}
                data-key={row.key}
                data-kind={row.kind}
                data-tooltip={row.title}
                className={['kit-track-row', isSelected && 'selected', row.dimmed && 'dimmed', row.tone]
                    .filter(Boolean)
                    .join(' ')}
                style={{ height: rowHeight(row), paddingLeft: row.depth * LEVEL + 24 }}
                onClick={() => onSelect(row.key)}
            >
                {Array.from({ length: row.depth }, (_, k) => (
                    <span key={k} className="kit-track-guide" style={{ left: 11 + k * LEVEL }} />
                ))}
                {row.branch && (
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={row.open ? 'Close' : 'Open'}
                        className={row.open ? 'kit-track-chevron open' : 'kit-track-chevron'}
                        style={{ left: row.depth * LEVEL + 6 }}
                        onClick={(e) => {
                            e.stopPropagation();
                            onToggle(row.key, !row.open);
                        }}
                    >
                        <Icon name="arrow" size={12} />
                    </button>
                )}
                {row.icon !== undefined && (
                    <span className="kit-track-icon">
                        {typeof row.icon === 'string' ? <Icon name={row.icon} size={16} /> : row.icon}
                    </span>
                )}
                <span className="kit-track-label">{row.label}</span>
                {row.actions}
                {row.keyState && onKeyClick && (
                    <KeyButton state={row.keyState} title={row.keyTitle} onClick={() => onKeyClick(row.key)} />
                )}
            </div>
        );
        return wrapRow ? wrapRow(row, element) : element;
    };

    return (
        <div
            ref={list}
            role="tree"
            aria-label={label}
            tabIndex={0}
            aria-activedescendant={rows[index] ? `track-${rows[index].key}` : undefined}
            className={['kit-track-list', className].filter(Boolean).join(' ')}
            onKeyDown={onKeyDown}
        >
            {rows.map(rowView)}
        </div>
    );
};

export { rowHeight, TRACK_ROW_HEIGHT, TrackList };
export type { TrackRow };
