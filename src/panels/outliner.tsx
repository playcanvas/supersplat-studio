import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { useRef, useState } from 'react';

import { COMPONENT_TYPES, ELEMENT_TYPES, parents, subtree } from '../scene/ops';
import type { IdTable, Selection } from '../scene/ops';
import { VOLUME_SHAPES } from '../scene/volume';
import { ContextMenu, PanelHeader, PanelHeaderButton, TreeView } from '../ui-kit';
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
    /** Adds a volume on a node of its own, to place in the view; absent until the viewer has loaded. */
    onAddVolume?: () => void;
    /** Names a node, element or animation; undefined clears the name. */
    onRename: (target: Selection, name: string | undefined) => void;
    onDelete: (target: Selection) => void;
    /** Duplicates an animation. */
    onDuplicateAnimation: (index: number) => void;
    /** Moves a node under a parent (-1 for the top level), before a sibling or after the last. */
    onMoveNode: (index: number, parent: number, before: number | null) => void;
    /** Moves an element onto another node. */
    onMoveElement: (type: string, index: number, node: number) => void;
    /** A row's drag started (what it is) or ended (null), for drops elsewhere, as on the timeline. */
    onDragChange?: (target: Selection | null) => void;
    /** A component being dragged from the inspector, which a node's row takes, moving it there. */
    componentDrag?: { type: string; index: number } | null;
};

const ELEMENT_LABELS: Record<string, string> = {
    splat: 'Splat',
    camera: 'Camera',
    annotation: 'Annotation',
    sound: 'Sound',
    collision: 'Collision',
    volume: 'Volume',
    effect: 'Effect'
};

// each kind's icon
const KIND_ICONS: Record<string, string> = {
    scene: 'colors',
    node: 'group',
    splat: 'node-splat',
    camera: 'camera-panel',
    annotation: 'annotation',
    sound: 'sound',
    collision: 'collision',
    volume: 'node-box',
    effect: 'effect',
    animation: 'play'
};

// A row of the tree as shown: the scene's settings, a node, an element on a node, or an animation
type Row = {
    key: string;
    depth: number;
    target: Selection;
    label: string;
    placeholder: string;
    kind: string;
    /** Its icon, when not its kind's: a node placing a volume's shape shows the shape's. */
    icon?: string;
    badge?: string;
    /** A node row's node. */
    node?: number;
    /** An element row's element. */
    element?: { type: string; index: number };
    /** An animation row's animation. */
    animation?: number;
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
        (a.kind === 'element' && b.kind === 'element' && a.type === b.type && a.id === b.id) ||
        (a.kind === 'animation' && b.kind === 'animation' && a.id === b.id));

/**
 * The scene as a tree of nodes, edited as trees usually are: drag a node onto another to put it
 * under it, or between two to place it beside them. What a node carries is shown in the inspector
 * (its row shows the icon of the first); a component's header there drags onto a node to move it.
 * Components on no node (a non-spatial sound) sit under the scene;
 * double-click, F2 or Enter renames; Delete removes; right-click for the rest. Arrow keys move
 * through the rows and open and close nodes. The animations follow the nodes, each marked when
 * it plays on start.
 */
const Outliner = ({
    doc,
    ids,
    selection,
    onSelect,
    onAddNode,
    onAddSplat,
    onAddCamera,
    onAddVolume,
    onRename,
    onDelete,
    onDuplicateAnimation,
    onMoveNode,
    onMoveElement,
    onDragChange,
    componentDrag
}: OutlinerProps) => {
    const parent = parents(doc);
    const elements = doc.elements as Record<string, { name?: string; node?: number }[]> | undefined;
    const effects = doc.elements?.effect ?? [];
    // an element's node: an effect's is its volume's
    const nodeOf = (type: string, index: number) =>
        type === 'effect' ? doc.elements?.volume?.[effects[index]?.volume]?.node : elements?.[type]?.[index]?.node;
    const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
    // the row being renamed; the ref for the context menu's closing, which reads it synchronously
    const [renaming, setRenamingState] = useState<string | null>(null);
    const renamingRef = useRef<string | null>(null);
    const setRenaming = (key: string | null) => {
        renamingRef.current = key;
        setRenamingState(key);
    };
    const startRename = (key: string) => setRenaming(key);

    // the selection's node (a component's is the node it's on), and the nodes above it, stay open
    // so it is in view
    const open = new Set<string>();
    const selectedNode =
        selection.kind === 'node'
            ? ids.nodes.indexOf(selection.id)
            : selection.kind === 'element'
              ? (nodeOf(selection.type, ids.elements[selection.type]?.indexOf(selection.id) ?? -1) ?? -1)
              : -1;
    for (let i = parent[selectedNode] ?? -1; i >= 0; i = parent[i]) {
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
    const elementRow = (type: string, i: number, depth: number, owner: number) => {
        const element = elements![type][i];
        const id = ids.elements[type]?.[i];
        if (!id) return;
        const placeholder = `${ELEMENT_LABELS[type]} ${i}`;
        rows.push({
            key: `${type}:${id}`,
            depth,
            target: { kind: 'element', type, id },
            label: element.name ?? placeholder,
            placeholder,
            kind: type,
            badge: type === 'camera' && doc.start?.camera === i ? 'start' : undefined,
            element: { type, index: i },
            owner,
            branch: false
        });
    };
    // the elements on a node; each volume's effects under it, going with it
    const elementRows = (filter: (node: number | undefined) => boolean, depth: number) => {
        for (const type of ELEMENT_TYPES) {
            if (type === 'effect') continue;
            (elements?.[type] ?? []).forEach((element, i) => {
                if (!filter(element.node)) return;
                elementRow(type, i, depth, element.node ?? -1);
                if (type !== 'volume') return;
                // owned by no node, so not dragged on their own
                effects.forEach((effect, e) => effect.volume === i && elementRow('effect', e, depth + 1, -1));
            });
        }
    };
    // each node's icon: the shape it places for a volume, or its first component's
    const icons = new Map<number, string>();
    for (const type of COMPONENT_TYPES) {
        for (const element of elements?.[type] ?? []) {
            if (element.node !== undefined && !icons.has(element.node)) icons.set(element.node, KIND_ICONS[type]);
        }
    }
    for (const volume of doc.elements?.volume ?? []) {
        for (const shape of volume.shapes) {
            const icon = VOLUME_SHAPES.find((s) => s.value === shape.shape)?.icon;
            if (icon) icons.set(shape.node, icon);
        }
    }
    const startNode = doc.start?.camera !== undefined ? doc.elements?.camera?.[doc.start.camera]?.node : undefined;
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
            icon: icons.get(index),
            badge: startNode === index ? 'start' : undefined,
            node: index,
            owner: parent[index],
            branch: !!node.children?.length
        });
        // what it carries is in the inspector, so only its child nodes go under it
        if (!isOpen(index)) return;
        for (const child of node.children ?? []) nodeRows(child, depth + 1);
    };
    // elements with no node (a non-spatial sound) sit under the scene
    elementRows((n) => n === undefined, 1);
    doc.nodes.forEach((_, i) => parent[i] === -1 && nodeRows(i, 0));
    (doc.animations ?? []).forEach((animation, i) => {
        const id = ids.animations[i]?.id;
        if (!id) return;
        const placeholder = `Animation ${i}`;
        rows.push({
            key: `animation:${id}`,
            depth: 0,
            target: { kind: 'animation', id },
            label: animation.name ?? placeholder,
            placeholder,
            kind: 'animation',
            badge: doc.start?.animations?.includes(i) ? 'start' : undefined,
            animation: i,
            owner: -1,
            branch: false
        });
    });

    // a component selected elsewhere marks the node it's on
    const selectedRow =
        selection.kind === 'element' && selectedNode >= 0
            ? rows.find((r) => r.node === selectedNode)
            : rows.find((r) => same(selection, r.target));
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
        icon: row.icon ?? KIND_ICONS[row.kind],
        kind: row.kind,
        badge: row.badge,
        branch: row.branch,
        open: row.node !== undefined ? isOpen(row.node) : undefined,
        // a volume stays on its node, its shapes being on that node's children
        draggable:
            row.kind !== 'scene' &&
            row.kind !== 'animation' &&
            row.kind !== 'volume' &&
            !(row.element && row.owner < 0),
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
                    icon="node-box"
                    label="Add volume"
                    title={
                        onAddVolume
                            ? 'Add a volume on a node of its own, and place it where you click in the view'
                            : 'Volumes can be added once the scene has loaded'
                    }
                    disabled={!onAddVolume}
                    onClick={onAddVolume}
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
                onDragChange={(key) => onDragChange?.(key ? (byKey.get(key)?.target ?? null) : null)}
                // a component dragged from the inspector onto another node moves there; a volume
                // stays on its node, its shapes being on its children
                canDropInto={(key) => {
                    const node = byKey.get(key)?.node;
                    return (
                        !!componentDrag &&
                        componentDrag.type !== 'volume' &&
                        node !== undefined &&
                        node !== nodeOf(componentDrag.type, componentDrag.index)
                    );
                }}
                onDropInto={(key) => {
                    const node = byKey.get(key)?.node;
                    if (componentDrag && node !== undefined)
                        onMoveElement(componentDrag.type, componentDrag.index, node);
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
                    const node = row.node;
                    const animation = row.animation;
                    return (
                        <ContextMenu
                            key={row.key}
                            onOpenChange={(opened) => opened && onSelect(row.target)}
                            // closing for Rename, the focus goes to the rename field, not the row
                            onCloseAutoFocus={(e) => {
                                if (!renamingRef.current) return;
                                e.preventDefault();
                                document.querySelector<HTMLInputElement>('.outliner .kit-tree-rename')?.focus();
                            }}
                            items={[
                                ...(node !== undefined
                                    ? [
                                          { text: 'Add child node', icon: 'group', onSelect: () => onAddNode(node) },
                                          {
                                              text: 'Add camera from view',
                                              icon: 'camera-panel',
                                              disabled: !onAddCamera,
                                              onSelect: () => onAddCamera?.(node)
                                          },
                                          null
                                      ]
                                    : []),
                                { text: 'Rename', shortcut: 'F2', onSelect: () => startRename(row.key) },
                                ...(animation !== undefined
                                    ? [
                                          {
                                              text: 'Duplicate',
                                              icon: 'copy',
                                              onSelect: () => onDuplicateAnimation(animation)
                                          }
                                      ]
                                    : []),
                                {
                                    text: 'Delete',
                                    icon: 'delete',
                                    shortcut: '⌫',
                                    destructive: true,
                                    onSelect: () => onDelete(row.target)
                                }
                            ]}
                        >
                            {view}
                        </ContextMenu>
                    );
                }}
            />
        </aside>
    );
};

export { ELEMENT_LABELS, KIND_ICONS, Outliner };
