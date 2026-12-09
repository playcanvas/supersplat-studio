import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { Box, MapPin, Shield, Volume2, Wand2, Video, Zap } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { ELEMENT_TYPES, parents, subtree } from '../scene/ops';
import type { IdTable, Selection } from '../scene/ops';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuShortcut,
    ContextMenuTrigger
} from '../ui/context-menu';
import { PanelHeader, PanelHeaderButton, TreeView } from '../ui-kit';
import type { TreeItem, Where } from '../ui-kit';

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

// the editor's icons where it has one for the kind, lucide's otherwise
const ICONS: Record<string, string | ReactNode> = {
    scene: 'colors',
    node: 'group',
    splat: 'node-splat',
    camera: 'camera-panel',
    annotation: <MapPin />,
    sound: <Volume2 />,
    collision: <Shield />,
    volume: 'node-box',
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

type Dragged = { kind: 'node'; index: number } | { kind: 'element'; type: string; index: number };

const same = (a: Selection, b: Selection) =>
    a.kind === b.kind &&
    (a.kind === 'scene' ||
        (a.kind === 'node' && b.kind === 'node' && a.id === b.id) ||
        (a.kind === 'element' && b.kind === 'element' && a.type === b.type && a.id === b.id));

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
    // the row being renamed; the ref for the context menu's closing, which reads it synchronously
    const [renaming, setRenamingState] = useState<string | null>(null);
    const renamingRef = useRef<string | null>(null);
    const setRenaming = (key: string | null) => {
        renamingRef.current = key;
        setRenamingState(key);
    };
    const startRename = (key: string) => setRenaming(key);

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

    const selectedRow = rows.find((r) => same(selection, r.target));
    const byKey = new Map(rows.map((r) => [r.key, r]));

    const toggle = (row: Row, opened: boolean) => {
        if (row.node === undefined) return;
        const id = ids.nodes[row.node];
        // closing a node with the selection inside selects the node instead, so it stays in view
        if (
            !opened &&
            selectedNode >= 0 &&
            selectedNode !== row.node &&
            subtree(doc, row.node).includes(selectedNode)
        ) {
            onSelect(row.target);
        }
        setCollapsed((set) => {
            const copy = new Set(set);
            if (opened) copy.delete(id);
            else copy.add(id);
            return copy;
        });
    };

    // --- moving rows ---

    const draggedOf = (row: Row): Dragged =>
        row.element
            ? { kind: 'element', type: row.element.type, index: row.element.index }
            : { kind: 'node', index: row.node! };

    // where a dragged row may go over another: an element onto a node (or an element, meaning its
    // node); a node before, after or into another, but not into its own subtree
    const dropAt = (from: Row, over: Row, suggested: Where): Where | null => {
        const what = draggedOf(from);
        if (what.kind === 'element') {
            const node = over.node ?? (over.element ? over.owner : -1);
            return node >= 0 ? 'into' : null;
        }
        if (over.node === undefined) return null;
        if (subtree(doc, what.index).includes(over.node)) return null;
        return suggested;
    };

    // the siblings a node row sits among, in the order shown
    const siblings = (row: Row) =>
        row.owner >= 0
            ? (doc.nodes[row.owner].children ?? [])
            : doc.nodes.flatMap((_, i) => (parent[i] === -1 ? [i] : []));

    const onDropOn = (from: Row, over: Row, where: Where) => {
        const what = draggedOf(from);
        if (what.kind === 'element') {
            onMoveElement(what.type, what.index, over.node ?? over.owner);
            return;
        }
        const node = over.node!;
        if (where === 'into') {
            onMoveNode(what.index, node, null);
            return;
        }
        const list = siblings(over).filter((i) => i !== what.index);
        const at = list.indexOf(node);
        const before = where === 'before' ? node : (list[at + 1] ?? null);
        onMoveNode(what.index, over.owner, before);
    };

    const items: TreeItem[] = rows.map((row) => ({
        key: row.key,
        depth: row.depth,
        label: row.label,
        placeholder: row.placeholder,
        icon: ICONS[row.kind],
        kind: row.kind,
        badge: row.badge,
        branch: row.branch,
        open: row.node !== undefined ? isOpen(row.node) : undefined,
        draggable: row.kind !== 'scene' && !(row.element && row.owner < 0),
        renamable: row.kind !== 'scene',
        deletable: row.kind !== 'scene'
    }));

    return (
        <aside className="outliner">
            <PanelHeader className="outliner-header" icon="node-splat" title="Scene Manager">
                <PanelHeaderButton
                    icon="import"
                    label="Add splat"
                    title={
                        onAddSplat
                            ? 'Add a splat from a file: a PLY as a source, other formats copied into the project, on a node of its own'
                            : 'A project opened from a folder can add splats'
                    }
                    disabled={!onAddSplat}
                    onClick={onAddSplat}
                />
                <PanelHeaderButton
                    icon="plus"
                    label="Add node"
                    title="Add a top-level node"
                    onClick={() => onAddNode(-1)}
                />
            </PanelHeader>
            <TreeView
                className="tree"
                label="Scene"
                items={items}
                selected={selectedRow?.key ?? null}
                renaming={renaming}
                onRenamingChange={setRenaming}
                onSelect={(key) => {
                    const row = byKey.get(key);
                    if (row) onSelect(row.target);
                }}
                onToggle={(key, opened) => {
                    const row = byKey.get(key);
                    if (row) toggle(row, opened);
                }}
                onRename={(key, name) => {
                    const row = byKey.get(key);
                    if (row) onRename(row.target, name);
                }}
                onDelete={(key) => {
                    const row = byKey.get(key);
                    if (row) onDelete(row.target);
                }}
                dropAt={(from, over, suggested) => {
                    const a = byKey.get(from);
                    const b = byKey.get(over);
                    return a && b ? dropAt(a, b, suggested) : null;
                }}
                onDrop={(from, over, where) => {
                    const a = byKey.get(from);
                    const b = byKey.get(over);
                    if (a && b) onDropOn(a, b, where);
                }}
                // below the rows: a node dropped there goes to the top level, last
                canDropEnd={(from) => byKey.get(from)?.node !== undefined}
                onDropEnd={(from) => {
                    const row = byKey.get(from);
                    if (row?.node !== undefined) onMoveNode(row.node, -1, null);
                }}
                wrapRow={(item, view) => {
                    const row = byKey.get(item.key)!;
                    if (row.kind === 'scene') return view;
                    return (
                        <ContextMenu key={row.key} onOpenChange={(opened) => opened && onSelect(row.target)}>
                            <ContextMenuTrigger asChild>{view}</ContextMenuTrigger>
                            {/* closing for Rename, the focus goes to the rename field, not the row */}
                            <ContextMenuContent
                                onCloseAutoFocus={(e) => {
                                    if (!renamingRef.current) return;
                                    e.preventDefault();
                                    document.querySelector<HTMLInputElement>('.outliner .kit-tree-rename')?.focus();
                                }}
                            >
                                {row.node !== undefined && (
                                    <>
                                        <ContextMenuItem onSelect={() => onAddNode(row.node!)}>
                                            <Box />
                                            Add child node
                                        </ContextMenuItem>
                                        <ContextMenuItem
                                            disabled={!onAddCamera}
                                            onSelect={() => onAddCamera?.(row.node!)}
                                        >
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
                }}
            />
        </aside>
    );
};

export { Outliner };
