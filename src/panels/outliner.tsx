import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import {
    Box,
    BoxSelect,
    ChevronRight,
    MapPin,
    Palette,
    Plus,
    Shield,
    Sparkles,
    Volume2,
    Wand2,
    Video,
    Zap
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent, ReactNode } from 'react';

import { cn } from '../lib/cn';
import { ELEMENT_TYPES, parents, subtree } from '../scene/ops';
import type { IdTable, Selection } from '../scene/ops';
import { Button } from '../ui/button';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuShortcut,
    ContextMenuTrigger
} from '../ui/context-menu';

type OutlinerProps = {
    doc: ExperienceSettingsV3;
    ids: IdTable;
    selection: Selection;
    onSelect: (selection: Selection) => void;
    /** Adds an empty node under a node, or at the top level (-1). */
    onAddNode: (parent: number) => void;
    /** Adds a splat from a file, copied into the project's folder; absent when there is none. */
    onAddSplat?: () => void;
    /** Adds a camera on a node at the current view; absent until the viewer has loaded. */
    onAddCamera?: (node: number) => void;
    /** Names a node or element; undefined clears the name. */
    onRename: (target: Selection, name: string | undefined) => void;
    onDelete: (target: Selection) => void;
    /** Moves a node under a parent (-1 for the top level), before a sibling or after the last. */
    onMoveNode: (index: number, parent: number, before: number | null) => void;
    /** Moves an element onto another node. */
    onMoveElement: (type: string, index: number, node: number) => void;
};

const LABELS: Record<string, string> = {
    splat: 'Splat',
    camera: 'Camera',
    annotation: 'Annotation',
    sound: 'Sound',
    collision: 'Collision',
    volume: 'Volume',
    effect: 'Effect',
    trigger: 'Trigger'
};

const ICONS: Record<string, ReactNode> = {
    scene: <Palette />,
    node: <Box />,
    splat: <Sparkles />,
    camera: <Video />,
    annotation: <MapPin />,
    sound: <Volume2 />,
    collision: <Shield />,
    volume: <BoxSelect />,
    effect: <Wand2 />,
    trigger: <Zap />
};

// A row of the tree as shown: the scene's settings, a node, or an element on a node
type Row = {
    key: string;
    depth: number;
    target: Selection;
    label: string;
    placeholder: string;
    kind: string;
    badge?: string;
    /** A node row's node. */
    node?: number;
    /** An element row's element. */
    element?: { type: string; index: number };
    /** A node row's parent, or an element row's node: -1 for none. */
    owner: number;
    /** Whether a node row has anything below it. */
    branch: boolean;
};

type Where = 'before' | 'into' | 'after';
type Dragged = { kind: 'node'; index: number } | { kind: 'element'; type: string; index: number };
type Drop = { key: string; where: Where } | { key: 'top'; where: 'into' };

const same = (a: Selection, b: Selection) =>
    a.kind === b.kind &&
    (a.kind === 'scene' ||
        (a.kind === 'node' && b.kind === 'node' && a.id === b.id) ||
        (a.kind === 'element' && b.kind === 'element' && a.type === b.type && a.id === b.id));

// tells the browser, and the app's file drop handling, that this is a row being moved
const DRAG_TYPE = 'application/x-studio-tree';

/**
 * The scene as a tree, edited as trees usually are: drag a node onto another to put it under
 * it, or between two to place it beside them; drag an element onto a node to move it there;
 * double-click, F2 or Enter renames; Delete removes; right-click for the rest. Arrow keys move
 * through the rows and open and close nodes.
 */
const Outliner = ({
    doc,
    ids,
    selection,
    onSelect,
    onAddNode,
    onAddSplat,
    onAddCamera,
    onRename,
    onDelete,
    onMoveNode,
    onMoveElement
}: OutlinerProps) => {
    const parent = parents(doc);
    const elements = doc.elements as Record<string, { name?: string; node?: number }[]> | undefined;
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
    const [renaming, setRenaming] = useState<string | null>(null);
    const [drop, setDrop] = useState<Drop | null>(null);
    const dragged = useRef<Dragged | null>(null);
    const tree = useRef<HTMLDivElement>(null);
    const renameField = useRef<HTMLInputElement>(null);

    // the selection's node, and the nodes above it, stay open so it is in view
    const open = new Set<string>();
    const selectedNode =
        selection.kind === 'node'
            ? ids.nodes.indexOf(selection.id)
            : selection.kind === 'element'
              ? (elements?.[selection.type]?.[ids.elements[selection.type]?.indexOf(selection.id) ?? -1]?.node ?? -1)
              : -1;
    for (let i = selection.kind === 'node' ? (parent[selectedNode] ?? -1) : selectedNode; i >= 0; i = parent[i]) {
        open.add(ids.nodes[i]);
    }
    const isOpen = (index: number) => open.has(ids.nodes[index]) || !collapsed.has(ids.nodes[index]);

    // the rows as shown
    const rows: Row[] = [
        {
            key: 'scene',
            depth: 0,
            target: { kind: 'scene' },
            label: 'Look and background',
            placeholder: '',
            kind: 'scene',
            owner: -1,
            branch: false
        }
    ];
    const elementRows = (filter: (node: number | undefined) => boolean, depth: number) => {
        for (const type of ELEMENT_TYPES) {
            (elements?.[type] ?? []).forEach((element, i) => {
                const id = ids.elements[type]?.[i];
                if (!id || !filter(element.node)) return;
                const placeholder = `${LABELS[type]} ${i}`;
                rows.push({
                    key: `${type}:${id}`,
                    depth,
                    target: { kind: 'element', type, id },
                    label: element.name ?? placeholder,
                    placeholder,
                    kind: type,
                    badge: type === 'camera' && doc.start?.camera === i ? 'start' : undefined,
                    element: { type, index: i },
                    owner: element.node ?? -1,
                    branch: false
                });
            });
        }
    };
    const placedOn = new Set(ELEMENT_TYPES.flatMap((type) => (elements?.[type] ?? []).map((e) => e.node)));
    const nodeRows = (index: number, depth: number) => {
        const node = doc.nodes[index];
        const placeholder = `Node ${index}`;
        rows.push({
            key: `node:${ids.nodes[index]}`,
            depth,
            target: { kind: 'node', id: ids.nodes[index] },
            label: node.name ?? placeholder,
            placeholder,
            kind: 'node',
            node: index,
            owner: parent[index],
            branch: !!node.children?.length || placedOn.has(index)
        });
        if (!isOpen(index)) return;
        elementRows((n) => n === index, depth + 1);
        for (const child of node.children ?? []) nodeRows(child, depth + 1);
    };
    // elements with no node (a non-spatial sound) sit under the scene
    elementRows((n) => n === undefined, 1);
    doc.nodes.forEach((_, i) => parent[i] === -1 && nodeRows(i, 0));

    const selectedRow = rows.findIndex((r) => same(selection, r.target));

    // the selected row scrolls into view, as when it is picked in the viewport
    useEffect(() => {
        const key = rows[selectedRow]?.key;
        if (key) tree.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
        // only when the selection changes
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedRow]);

    // the rename field takes the focus when it opens
    useEffect(() => {
        if (renaming) renameField.current?.focus();
    }, [renaming]);

    const toggle = (row: Row, opened?: boolean) => {
        if (row.node === undefined) return;
        const id = ids.nodes[row.node];
        const next = opened ?? !isOpen(row.node);
        // closing a node with the selection inside selects the node instead, so it stays in view
        if (!next && selectedNode >= 0 && selectedNode !== row.node && subtree(doc, row.node).includes(selectedNode)) {
            onSelect(row.target);
        }
        setCollapsed((set) => {
            const copy = new Set(set);
            if (next) copy.delete(id);
            else copy.add(id);
            return copy;
        });
    };

    // --- moving rows ---

    // where a drop over a row would put the dragged row, or null where it can't go
    const dropAt = (row: Row, e: DragEvent): Where | null => {
        const what = dragged.current;
        if (!what) return null;
        if (what.kind === 'element') {
            // onto a node, or onto an element, meaning its node
            const node = row.node ?? (row.element ? row.owner : -1);
            return node >= 0 ? 'into' : null;
        }
        if (row.node === undefined) return null;
        if (subtree(doc, what.index).includes(row.node)) return null;
        const rect = e.currentTarget.getBoundingClientRect();
        const y = (e.clientY - rect.top) / rect.height;
        return y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into';
    };

    // the siblings a node row sits among, in the order shown
    const siblings = (row: Row) =>
        row.owner >= 0
            ? (doc.nodes[row.owner].children ?? [])
            : doc.nodes.flatMap((_, i) => (parent[i] === -1 ? [i] : []));

    const onDropOn = (row: Row, where: Where) => {
        const what = dragged.current;
        if (!what) return;
        if (what.kind === 'element') {
            const node = row.node ?? row.owner;
            onMoveElement(what.type, what.index, node);
            return;
        }
        const node = row.node!;
        if (where === 'into') {
            onMoveNode(what.index, node, null);
            return;
        }
        const list = siblings(row).filter((i) => i !== what.index);
        const at = list.indexOf(node);
        const before = where === 'before' ? node : (list[at + 1] ?? null);
        onMoveNode(what.index, row.owner, before);
    };

    const endDrag = () => {
        dragged.current = null;
        setDrop(null);
    };

    // --- the keyboard ---

    const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (renaming) return;
        const row = rows[selectedRow];
        const go = (i: number) => rows[i] && onSelect(rows[i].target);
        switch (e.key) {
            case 'ArrowDown':
                go(Math.min(rows.length - 1, selectedRow + 1));
                break;
            case 'ArrowUp':
                go(Math.max(0, selectedRow - 1));
                break;
            case 'ArrowRight':
                if (row?.node !== undefined && row.branch && !isOpen(row.node)) toggle(row, true);
                else if (row?.branch) go(selectedRow + 1);
                break;
            case 'ArrowLeft':
                if (row?.node !== undefined && row.branch && isOpen(row.node)) toggle(row, false);
                else if (row && row.owner >= 0) onSelect({ kind: 'node', id: ids.nodes[row.owner] });
                break;
            case 'F2':
            case 'Enter':
                if (row && row.kind !== 'scene') startRename(row.key);
                break;
            case 'Delete':
            case 'Backspace':
                if (row && row.kind !== 'scene') onDelete(row.target);
                break;
            default:
                return;
        }
        e.preventDefault();
    };

    // the row being renamed, read synchronously: Enter or Escape finishes, and the blur that
    // follows as the field goes must not finish it again
    const editing = useRef<string | null>(null);
    const startRename = (key: string) => {
        editing.current = key;
        setRenaming(key);
    };
    const finishRename = (row: Row, value: string | null) => {
        if (editing.current !== row.key) return;
        editing.current = null;
        setRenaming(null);
        tree.current?.focus();
        if (value === null) return;
        const name = value.trim() || undefined;
        if (name !== (row.label === row.placeholder ? undefined : row.label)) onRename(row.target, name);
    };

    const rowView = (row: Row) => {
        const selected = same(selection, row.target);
        const dropping = drop && drop.key === row.key ? drop.where : null;
        // the tree, which has the focus, takes the keys for its rows (aria-activedescendant)
        const view = (
            // eslint-disable-next-line jsx-a11y/click-events-have-key-events
            <div
                id={`tree-${row.key}`}
                role="treeitem"
                tabIndex={-1}
                aria-selected={selected}
                aria-expanded={row.branch && row.node !== undefined ? isOpen(row.node) : undefined}
                data-key={row.key}
                className={cn('tree-row', selected && 'selected', dropping && `drop-${dropping}`)}
                style={{ paddingLeft: 4 + row.depth * 14 }}
                draggable={row.kind !== 'scene' && !(row.element && row.owner < 0) && renaming !== row.key}
                onClick={() => onSelect(row.target)}
                onDoubleClick={() => row.kind !== 'scene' && startRename(row.key)}
                onDragStart={(e) => {
                    dragged.current = row.element
                        ? { kind: 'element', type: row.element.type, index: row.element.index }
                        : { kind: 'node', index: row.node! };
                    e.dataTransfer.setData(DRAG_TYPE, row.key);
                    e.dataTransfer.effectAllowed = 'move';
                    onSelect(row.target);
                }}
                onDragOver={(e) => {
                    // files dragged in are the app's to take
                    if (!dragged.current) return;
                    const where = dropAt(row, e);
                    e.stopPropagation();
                    if (!where) {
                        setDrop(null);
                        return;
                    }
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (drop?.key !== row.key || drop.where !== where) setDrop({ key: row.key, where });
                }}
                onDrop={(e) => {
                    if (!dragged.current) return;
                    const where = dropAt(row, e);
                    e.preventDefault();
                    e.stopPropagation();
                    if (where) onDropOn(row, where);
                    endDrag();
                }}
                onDragEnd={endDrag}
            >
                {row.branch ? (
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={row.node !== undefined && isOpen(row.node) ? 'Close' : 'Open'}
                        className="flex size-4 shrink-0 cursor-pointer items-center justify-center text-muted-foreground hover:text-foreground"
                        onClick={(e) => {
                            e.stopPropagation();
                            toggle(row);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                    >
                        <ChevronRight
                            className={cn(
                                'size-3.5 transition-transform',
                                row.node !== undefined && isOpen(row.node) && 'rotate-90'
                            )}
                        />
                    </button>
                ) : (
                    <span className="size-4 shrink-0" />
                )}
                <span className={`tree-kind tree-kind-${row.kind}`}>{ICONS[row.kind]}</span>
                {renaming === row.key ? (
                    <input
                        ref={renameField}
                        className="h-6 min-w-0 flex-1 rounded-sm border border-ring bg-background px-1 text-sm outline-none"
                        defaultValue={row.label === row.placeholder ? '' : row.label}
                        placeholder={row.placeholder}
                        onFocus={(e) => e.target.select()}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') finishRename(row, e.currentTarget.value);
                            else if (e.key === 'Escape') finishRename(row, null);
                        }}
                        onBlur={(e) => finishRename(row, e.target.value)}
                    />
                ) : (
                    <span className="tree-label">{row.label}</span>
                )}
                {row.badge && <span className="badge">{row.badge}</span>}
            </div>
        );
        if (row.kind === 'scene') return <div key={row.key}>{view}</div>;
        return (
            <ContextMenu key={row.key} onOpenChange={(opened) => opened && onSelect(row.target)}>
                <ContextMenuTrigger asChild>{view}</ContextMenuTrigger>
                {/* closing for Rename, the focus goes to the rename field, not the row */}
                <ContextMenuContent
                    onCloseAutoFocus={(e) => {
                        if (!editing.current) return;
                        e.preventDefault();
                        renameField.current?.focus();
                    }}
                >
                    {row.node !== undefined && (
                        <>
                            <ContextMenuItem onSelect={() => onAddNode(row.node!)}>
                                <Box />
                                Add child node
                            </ContextMenuItem>
                            <ContextMenuItem disabled={!onAddCamera} onSelect={() => onAddCamera?.(row.node!)}>
                                <Video />
                                Add camera from view
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                        </>
                    )}
                    <ContextMenuItem onSelect={() => startRename(row.key)}>
                        Rename
                        <ContextMenuShortcut>F2</ContextMenuShortcut>
                    </ContextMenuItem>
                    <ContextMenuItem variant="destructive" onSelect={() => onDelete(row.target)}>
                        Delete
                        <ContextMenuShortcut>⌫</ContextMenuShortcut>
                    </ContextMenuItem>
                </ContextMenuContent>
            </ContextMenu>
        );
    };

    return (
        <aside className="outliner">
            <div className="outliner-header">
                <span>Scene</span>
                <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    disabled={!onAddSplat}
                    title={
                        onAddSplat
                            ? 'Add a splat from a file, copied into the project folder, on a node of its own'
                            : 'A project opened from a folder can add splats'
                    }
                    onClick={onAddSplat}
                >
                    <Plus />
                    Splat
                </Button>
                <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2 text-xs"
                    title="Add a top-level node"
                    onClick={() => onAddNode(-1)}
                >
                    <Plus />
                    Node
                </Button>
            </div>
            <div
                ref={tree}
                role="tree"
                aria-label="Scene"
                tabIndex={0}
                aria-activedescendant={rows[selectedRow] ? `tree-${rows[selectedRow].key}` : undefined}
                className={cn('tree outline-none', drop?.key === 'top' && 'drop-top')}
                onKeyDown={onKeyDown}
                // below the rows: a node dropped there goes to the top level, last
                onDragOver={(e) => {
                    if (dragged.current?.kind !== 'node') return;
                    e.preventDefault();
                    if (drop?.key !== 'top') setDrop({ key: 'top', where: 'into' });
                }}
                onDragLeave={(e) => {
                    if (e.currentTarget === e.target) setDrop(null);
                }}
                onDrop={(e) => {
                    const what = dragged.current;
                    if (!what) return;
                    e.preventDefault();
                    if (what.kind === 'node') onMoveNode(what.index, -1, null);
                    endDrag();
                }}
            >
                {rows.map(rowView)}
            </div>
        </aside>
    );
};

export { Outliner };
