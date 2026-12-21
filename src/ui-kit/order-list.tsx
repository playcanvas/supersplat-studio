import { useState } from 'react';
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';

import { Icon } from './icon';
import { drag } from './timeline';

// A list whose order matters, as layers or what plays first: each row a grip, an icon and a name,
// then the owner's cells under the list's column headings (switches, say). Dragging a grip moves
// the row, a line showing where it lands; clicking a row selects it.

type OrderRow = {
    key: string;
    label: string;
    /** A kit icon's name, or any element. */
    icon?: string | ReactNode;
    /** The owner's controls, one per column. */
    cells?: ReactNode[];
    /** Marked as needing attention; `title` says why. */
    tone?: 'warning';
    /** Its tooltip. */
    title?: string;
};

type OrderListProps = {
    rows: OrderRow[];
    /** Its accessible name. */
    label: string;
    /** The columns' headings, over the rows' cells. */
    columns?: { label: string; title?: string }[];
    /** A row dragged from one place to another, its index after the move. */
    onMove: (from: number, to: number) => void;
    /** A row clicked. */
    onSelect?: (key: string) => void;
    /** The selected row's key. */
    selected?: string | null;
};

/**
 * Rows in an order the user sets by dragging their grips.
 *
 * @param props - The rows, the columns, and what moving and clicking a row do.
 * @returns The list.
 */
const OrderList = ({ rows, label, columns, onMove, onSelect, selected }: OrderListProps) => {
    const [moving, setMoving] = useState<{ from: number; to: number } | null>(null);

    const onGrip = (e: ReactPointerEvent<HTMLSpanElement>, from: number) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const height = (e.currentTarget.closest('.kit-order-row') as HTMLElement | null)?.offsetHeight || 24;
        const start = e.clientY;
        let to = from;
        drag(e, (ev, phase) => {
            to = Math.max(0, Math.min(rows.length - 1, from + Math.round((ev.clientY - start) / height)));
            if (phase === 'end') {
                setMoving(null);
                if (to !== from) onMove(from, to);
            } else {
                setMoving({ from, to });
            }
        });
    };

    return (
        <div className="kit-order-list" role="listbox" aria-label={label}>
            {columns && (
                <div className="kit-order-head" aria-hidden="true">
                    <span className="kit-order-head-label" />
                    {columns.map((c) => (
                        <span key={c.label} className="kit-order-cell" data-tooltip={c.title}>
                            {c.label}
                        </span>
                    ))}
                </div>
            )}
            {rows.map((row, i) => {
                const lands = moving && moving.to === i && moving.to !== moving.from;
                return (
                    // a row's own controls take the keyboard; a click on the rest selects it
                    // eslint-disable-next-line jsx-a11y/click-events-have-key-events
                    <div
                        key={row.key}
                        role="option"
                        aria-selected={row.key === selected}
                        tabIndex={-1}
                        data-key={row.key}
                        data-tooltip={row.title}
                        className={[
                            'kit-order-row',
                            row.key === selected && 'selected',
                            row.tone,
                            moving?.from === i && 'moving',
                            lands && (moving.to > moving.from ? 'lands-after' : 'lands-before')
                        ]
                            .filter(Boolean)
                            .join(' ')}
                        onClick={() => onSelect?.(row.key)}
                    >
                        <span
                            className="kit-order-grip"
                            role="button"
                            tabIndex={-1}
                            aria-label={`Move ${row.label}`}
                            onPointerDown={(e) => onGrip(e, i)}
                        >
                            <Icon name="grip" size={16} />
                        </span>
                        {row.icon !== undefined && (
                            <span className="kit-order-icon">
                                {typeof row.icon === 'string' ? <Icon name={row.icon} size={16} /> : row.icon}
                            </span>
                        )}
                        <span className="kit-order-label">{row.label}</span>
                        {row.cells?.map((cell, c) => (
                            <span key={c} className="kit-order-cell">
                                {cell}
                            </span>
                        ))}
                    </div>
                );
            })}
        </div>
    );
};

export { OrderList };
export type { OrderRow };
