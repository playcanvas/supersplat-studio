import { useEffect, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent, ReactElement, ReactNode } from 'react';

import { ContextMenu } from './context-menu';
import type { ContextMenuItem } from './context-menu';
import { Icon } from './icon';

// The editor's scene tree (scene-tree.ts on PCUI's TreeView), as a React component over a flat
// list of the rows on show: 30px rows, 18px a level with a guide line down each node's children,
// a chevron only on rows with children, a type icon, the name, an eye showing or hiding it; the
// selected row darker with an accent edge. Delete is the keyboard's and its owner's menus'. It handles selection, the keyboard, renaming in place and the
// drag-and-drop markers; what may be dropped where, and what a drop does, are its owner's.

type TreeItem = {
    key: string;
    depth: number;
    label: string;
    /** Shown, and offered when renaming, while it has no name of its own. */
    placeholder?: string;
    /** A kit icon's name, or any element. */
    icon?: string | ReactNode;
    /** What kind of row it is, for its owner's styles and tests: `data-kind`. */
    kind?: string;
    badge?: ReactNode;
    /** Has rows under it, so a chevron opens and closes it. */
    branch?: boolean;
    open?: boolean;
    draggable?: boolean;
    renamable?: boolean;
    deletable?: boolean;
    /** Shown dimmed, as a node hidden by a group above it. */
    dimmed?: boolean;
    /** Whether it shows, its eye open; no eye when absent. */
    visible?: boolean;
};

type Where = 'before' | 'into' | 'after';

type TreeViewProps = {
    items: TreeItem[];
    /** The selected row's key. */
    selected: string | null;
    /** The tree's accessible name. */
    label: string;
    onSelect: (key: string) => void;
    onToggle: (key: string, open: boolean) => void;
    /** A new name, or undefined to clear it. */
    onRename?: (key: string, name: string | undefined) => void;
    onDelete?: (key: string) => void;
    /** Its eye clicked: show it, or hide it. */
    onVisible?: (key: string, visible: boolean) => void;
    /** The row being renamed, when its owner starts renaming (as from a menu). */
    renaming?: string | null;
    onRenamingChange?: (key: string | null) => void;
    /**
     * Where a dragged row may go over another: the place the pointer suggests (its top quarter
     * before, its bottom quarter after, else into), adjusted, or null where it can't go.
     */
    dropAt?: (dragged: string, over: string, suggested: Where) => Where | null;
    onDrop?: (dragged: string, over: string, where: Where) => void;
    /** A drop below the rows; absent when there's nowhere to go there. */
    onDropEnd?: (dragged: string) => void;
    /** Whether a dragged row may be dropped below the rows. */
    canDropEnd?: (dragged: string) => boolean;
    /** A row's drag started (its key), or ended wherever it went (null), for drops elsewhere. */
    onDragChange?: (dragged: string | null) => void;
    /**
     * Whether something dragged from elsewhere in the app (not a row, nor files) may be dropped
     * into a row; its owner knows what's being dragged.
     */
    canDropInto?: (over: string) => boolean;
    /** Something dragged from elsewhere dropped into a row. */
    onDropInto?: (over: string) => void;
    /** Wraps a row, as in a context menu. */
    wrapRow?: (item: TreeItem, row: ReactElement) => ReactElement;
    /** The tree's own menu, on a right-click away from its rows (a row's own menu wins). */
    menu?: (ContextMenuItem | null)[];
    className?: string;
};

// tells the browser, and the app's file drop handling, that this is a row being moved
const DRAG_TYPE = 'application/x-kit-tree';

/** Where a dragged row would go over another: top quarter before, bottom quarter after, else into. */
const suggest = (e: DragEvent<HTMLElement>): Where => {
    const rect = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - rect.top) / rect.height;
    return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into';
};

const LEVEL = 18;

/**
 * A tree of rows, edited as the editor's: click selects; the chevron opens and closes; double-click,
 * F2 or Enter renames; Delete removes; the arrow keys move through it and open and close rows;
 * rows drag before, after or into others.
 *
 * @param props - The rows, the selection, and what happens on each action.
 * @returns The tree.
 */
const TreeView = ({
    items,
    selected,
    label,
    onSelect,
    onToggle,
    onRename,
    onDelete,
    onVisible,
    renaming: renamingProp,
    onRenamingChange,
    dropAt,
    onDrop,
    onDropEnd,
    canDropEnd,
    onDragChange,
    canDropInto,
    onDropInto,
    wrapRow,
    menu,
    className
}: TreeViewProps) => {
    const [ownRenaming, setOwnRenaming] = useState<string | null>(null);
    const renaming = renamingProp !== undefined ? renamingProp : ownRenaming;
    const setRenaming = (key: string | null) => {
        setOwnRenaming(key);
        onRenamingChange?.(key);
    };
    const [drop, setDrop] = useState<{ key: string; where: Where } | null>(null);
    const dragged = useRef<string | null>(null);
    const tree = useRef<HTMLDivElement>(null);
    // the row being renamed, read synchronously: Enter or Escape finishes, and the blur that
    // follows as the field goes must not finish it again
    const editing = useRef<string | null>(null);
    useEffect(() => {
        editing.current = renaming;
    }, [renaming]);

    const index = items.findIndex((i) => i.key === selected);

    // the selected row scrolls into view, as when it's picked in the viewport
    useEffect(() => {
        const key = items[index]?.key;
        if (key) tree.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
        // only when the selection moves
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [index]);

    const startRename = (item: TreeItem) => {
        if (!item.renamable || !onRename) return;
        editing.current = item.key;
        setRenaming(item.key);
    };
    const finishRename = (item: TreeItem, value: string | null) => {
        if (editing.current !== item.key) return;
        editing.current = null;
        setRenaming(null);
        tree.current?.focus();
        if (value === null) return;
        const name = value.trim() || undefined;
        const current = item.label === item.placeholder ? undefined : item.label;
        if (name !== current) onRename?.(item.key, name);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (renaming) return;
        const item = items[index];
        const go = (i: number) => items[i] && onSelect(items[i].key);
        switch (e.key) {
            case 'ArrowDown':
                go(Math.min(items.length - 1, index + 1));
                break;
            case 'ArrowUp':
                go(Math.max(0, index - 1));
                break;
            case 'ArrowRight':
                if (item?.branch && !item.open) onToggle(item.key, true);
                else if (item?.branch) go(index + 1);
                break;
            case 'ArrowLeft':
                if (item?.branch && item.open) {
                    onToggle(item.key, false);
                } else if (item) {
                    // the nearest row above at a lesser depth: the parent
                    for (let i = index - 1; i >= 0; i--) {
                        if (items[i].depth < item.depth) {
                            go(i);
                            break;
                        }
                    }
                }
                break;
            case 'F2':
            case 'Enter':
                if (item) startRename(item);
                break;
            case 'Delete':
            case 'Backspace':
                if (item?.deletable) onDelete?.(item.key);
                break;
            default:
                return;
        }
        e.preventDefault();
    };

    const endDrag = () => {
        if (dragged.current) onDragChange?.(null);
        dragged.current = null;
        setDrop(null);
    };

    const rowView = (item: TreeItem) => {
        const isSelected = item.key === selected;
        const dropping = drop?.key === item.key ? drop.where : null;
        const row = (
            // the tree, which has the focus, takes the keys for its rows (aria-activedescendant)
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events
            <div
                key={item.key}
                id={`tree-${item.key}`}
                role="treeitem"
                tabIndex={-1}
                aria-selected={isSelected}
                aria-expanded={item.branch ? !!item.open : undefined}
                aria-level={item.depth + 1}
                data-key={item.key}
                data-kind={item.kind}
                className={[
                    'kit-tree-row',
                    'tree-row',
                    isSelected && 'selected',
                    item.dimmed && 'dimmed',
                    dropping && `drop-${dropping}`
                ]
                    .filter(Boolean)
                    .join(' ')}
                style={{ paddingLeft: item.depth * LEVEL + (item.branch ? 26 : 8) }}
                draggable={!!item.draggable && renaming !== item.key}
                onClick={() => onSelect(item.key)}
                onDoubleClick={() => startRename(item)}
                onDragStart={(e) => {
                    dragged.current = item.key;
                    e.dataTransfer.setData(DRAG_TYPE, item.key);
                    e.dataTransfer.effectAllowed = 'move';
                    onSelect(item.key);
                    onDragChange?.(item.key);
                }}
                onDragOver={(e) => {
                    // files dragged in are the app's to take
                    const from = dragged.current;
                    if (!from) {
                        // something from elsewhere in the app, into this row
                        if (!canDropInto?.(item.key)) {
                            if (drop?.key === item.key) setDrop(null);
                            return;
                        }
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'move';
                        if (drop?.key !== item.key) setDrop({ key: item.key, where: 'into' });
                        return;
                    }
                    e.stopPropagation();
                    const where = from === item.key ? null : (dropAt ?? ((_, __, s) => s))(from, item.key, suggest(e));
                    if (!where) {
                        setDrop(null);
                        return;
                    }
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (drop?.key !== item.key || drop.where !== where) setDrop({ key: item.key, where });
                }}
                onDrop={(e) => {
                    const from = dragged.current;
                    if (!from) {
                        if (!canDropInto?.(item.key)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onDropInto?.(item.key);
                        setDrop(null);
                        return;
                    }
                    e.preventDefault();
                    e.stopPropagation();
                    const where = from === item.key ? null : (dropAt ?? ((_, __, s) => s))(from, item.key, suggest(e));
                    if (where) onDrop?.(from, item.key, where);
                    endDrag();
                }}
                onDragEnd={endDrag}
            >
                {/* the guide lines of the rows above it that it hangs under */}
                {Array.from({ length: item.depth }, (_, k) => (
                    <span key={k} className="kit-tree-guide" style={{ left: 13 + k * LEVEL }} />
                ))}
                {item.branch && (
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={item.open ? 'Close' : 'Open'}
                        className={item.open ? 'kit-tree-chevron open' : 'kit-tree-chevron'}
                        style={{ left: item.depth * LEVEL + 8 }}
                        onClick={(e) => {
                            e.stopPropagation();
                            onToggle(item.key, !item.open);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                    >
                        <Icon name="arrow" size={12} />
                    </button>
                )}
                {item.icon !== undefined && (
                    <span className="kit-tree-icon tree-kind">
                        {typeof item.icon === 'string' ? <Icon name={item.icon} size={16} /> : item.icon}
                    </span>
                )}
                {renaming === item.key ? (
                    <input
                        ref={(el) => {
                            // the field takes the focus when it opens
                            if (el && document.activeElement !== el) el.focus();
                        }}
                        className="kit-tree-rename"
                        aria-label={`Rename ${item.label}`}
                        defaultValue={item.label === item.placeholder ? '' : item.label}
                        placeholder={item.placeholder}
                        onFocus={(e) => e.target.select()}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') finishRename(item, e.currentTarget.value);
                            else if (e.key === 'Escape') finishRename(item, null);
                        }}
                        onBlur={(e) => finishRename(item, e.target.value)}
                    />
                ) : (
                    <span className="kit-tree-label tree-label">{item.label}</span>
                )}
                {item.badge && <span className="kit-tree-badge">{item.badge}</span>}
                {item.visible !== undefined && onVisible && renaming !== item.key && (
                    <button
                        type="button"
                        tabIndex={-1}
                        className={item.visible ? 'kit-tree-eye' : 'kit-tree-eye off'}
                        aria-label={`${item.visible ? 'Hide' : 'Show'} ${item.label}`}
                        aria-pressed={!item.visible}
                        data-tooltip={item.visible ? 'Hide in the view' : 'Show in the view'}
                        onClick={(e) => {
                            e.stopPropagation();
                            onVisible(item.key, !item.visible);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                    >
                        <Icon name={item.visible ? 'shown' : 'hidden'} size={16} />
                    </button>
                )}
            </div>
        );
        return wrapRow ? wrapRow(item, row) : row;
    };

    const view = (
        <div
            ref={tree}
            role="tree"
            aria-label={label}
            tabIndex={0}
            aria-activedescendant={items[index] ? `tree-${items[index].key}` : undefined}
            className={['kit-tree', drop?.key === '' && 'drop-end', className].filter(Boolean).join(' ')}
            onKeyDown={onKeyDown}
            // below the rows: a row dropped there goes to the end, at the top level
            onDragOver={(e) => {
                const from = dragged.current;
                if (!from || !onDropEnd || (canDropEnd && !canDropEnd(from))) return;
                e.preventDefault();
                if (drop?.key !== '') setDrop({ key: '', where: 'into' });
            }}
            onDragLeave={(e) => {
                // leaving the tree, or between rows for something from elsewhere
                if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setDrop(null);
                }
            }}
            onDrop={(e) => {
                const from = dragged.current;
                if (!from) return;
                e.preventDefault();
                if (onDropEnd && (!canDropEnd || canDropEnd(from))) onDropEnd(from);
                endDrag();
            }}
        >
            {items.map(rowView)}
        </div>
    );
    return menu ? <ContextMenu items={menu}>{view}</ContextMenu> : view;
};

export type { TreeItem, Where };
export { TreeView };
