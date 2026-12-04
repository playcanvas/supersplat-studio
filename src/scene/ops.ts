// Structural edits to the document: adding, deleting and reparenting nodes and elements. The
// format refers to nodes and elements by index, so every edit that moves an index rewrites the
// references to it, and Studio's id side table moves with the entries, so a selection (and undo)
// follows an entry when its index changes. Every function returns a new document and table and
// shares what it didn't change, as applySettings expects.

import type { CameraPose, ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

/** Internal ids, parallel to the document's tables: never saved. */
type IdTable = {
    nodes: string[];
    elements: Record<string, string[]>;
};

type Scene = { doc: ExperienceSettingsV3; ids: IdTable };

/** What the outliner can select: the scene, a node, or an element, by id. */
type Selection = { kind: 'scene' } | { kind: 'node'; id: string } | { kind: 'element'; type: string; id: string };

let counter = 0;
const newId = () => `e${++counter}`;

// the element types with a node, which the outliner shows under it
const ELEMENT_TYPES = ['splat', 'camera', 'annotation', 'sound', 'collision', 'volume', 'effect', 'trigger'] as const;

/** Fresh ids for every node and element of a document. */
const makeIds = (doc: ExperienceSettingsV3): IdTable => ({
    nodes: doc.nodes.map(newId),
    elements: Object.fromEntries(
        Object.entries(doc.elements ?? {}).map(([type, list]) => [type, (list as unknown[]).map(newId)])
    )
});

/** The index of a node or element id, or -1. */
const indexOf = (ids: IdTable, selection: Selection) => {
    if (selection.kind === 'node') return ids.nodes.indexOf(selection.id);
    if (selection.kind === 'element') return ids.elements[selection.type]?.indexOf(selection.id) ?? -1;
    return -1;
};

/** The parent of each node, -1 for a top-level one. */
const parents = (doc: ExperienceSettingsV3) => {
    const parent = new Array<number>(doc.nodes.length).fill(-1);
    doc.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parent[c] = i)));
    return parent;
};

/** A node and every node below it. */
const subtree = (doc: ExperienceSettingsV3, index: number): number[] => [
    index,
    ...(doc.nodes[index]?.children ?? []).flatMap((c) => subtree(doc, c))
];

// Old index to new index, -1 for a removed entry, for a table that drops `removed` entries
const dropMap = (length: number, removed: Set<number>) => {
    let next = 0;
    return Array.from({ length }, (_, i) => (removed.has(i) ? -1 : next++));
};

type Maps = { nodes?: number[]; elements?: Record<string, number[]> };

// The keys that hold an index into a table Studio renumbers: `node` into nodes, an element type
// into its element table (`camera` in `start` and in track targets, `volume` in effects and
// triggers, and so on). Asset keys (`gsplat`, `image`, `audio`, ...) are untouched
const remapRefs = (value: unknown, maps: Maps, key?: string): unknown => {
    if (typeof value === 'number' && key !== undefined) {
        const map = key === 'node' ? maps.nodes : maps.elements?.[key];
        return map ? map[value] : value;
    }
    if (Array.isArray(value)) {
        // a node's children, and an effect's splats, are lists of indices
        if (key === 'children' && maps.nodes) return value.map((i) => maps.nodes![i]).filter((i) => i >= 0);
        if (key === 'splats' && maps.elements?.splat) {
            return value.map((i) => maps.elements!.splat[i]).filter((i) => i >= 0);
        }
        return value.map((v) => remapRefs(v, maps));
    }
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, remapRefs(v, maps, k)]));
    }
    return value;
};

// Rewrites every reference in the document except the tables themselves, which the caller has
// already rebuilt. Sections without a reference that changed keep their objects
const rewrite = (doc: ExperienceSettingsV3, maps: Maps): ExperienceSettingsV3 => {
    const out = { ...doc } as Record<string, unknown>;
    for (const [key, section] of Object.entries(doc)) {
        if (key === 'assets' || key === 'version' || key === 'baseUrl') continue;
        const next = remapRefs(section, maps);
        out[key] = JSON.stringify(next) === JSON.stringify(section) ? section : next;
    }
    // keep unchanged element lists by reference too
    if (doc.elements && out.elements !== doc.elements) {
        const elements = out.elements as Record<string, unknown>;
        for (const [type, list] of Object.entries(doc.elements)) {
            if (JSON.stringify(elements[type]) === JSON.stringify(list)) elements[type] = list;
        }
    }
    return out as ExperienceSettingsV3;
};

/** Whether any animation track, or the start, refers to an element: deleting it would break them. */
const usedBy = (doc: ExperienceSettingsV3, type: string, index: number) => {
    const uses: string[] = [];
    if (type === 'camera' && doc.start?.camera === index) uses.push('the start camera');
    (doc.animations ?? []).forEach((a, i) => {
        if (a.tracks.some((t) => (t.target as Record<string, unknown>)[type] === index)) {
            uses.push(`animation ${a.name ?? i}`);
        }
    });
    return uses;
};

/**
 * Adds an empty node, under a parent or at the top level.
 *
 * @param scene - The document and its ids.
 * @param parent - The parent node's index, or -1.
 * @returns The scene and the new node's id.
 */
const addNode = ({ doc, ids }: Scene, parent: number) => {
    const index = doc.nodes.length;
    const nodes = [...doc.nodes, { name: `Node ${index}` }];
    if (parent >= 0) nodes[parent] = { ...nodes[parent], children: [...(nodes[parent].children ?? []), index] };
    const id = newId();
    return { scene: { doc: { ...doc, nodes }, ids: { ...ids, nodes: [...ids.nodes, id] } }, id };
};

/**
 * Deletes a node, the nodes below it and the elements on them. Refused (null) when that would
 * take the splat, or an element the start or an animation uses.
 *
 * @param scene - The document and its ids.
 * @param index - The node.
 * @returns The scene, or a reason it can't be done.
 */
const deleteNode = ({ doc, ids }: Scene, index: number): Scene | string => {
    const gone = new Set(subtree(doc, index));
    if (gone.size === doc.nodes.length) return 'A scene keeps at least one node';
    const elementMaps: Record<string, number[]> = {};
    const elements: Record<string, unknown[]> = {};
    const elementIds: Record<string, string[]> = {};
    for (const [type, list] of Object.entries(doc.elements ?? {}) as [string, { node?: number }[]][]) {
        const removed = new Set(list.flatMap((e, i) => (e.node !== undefined && gone.has(e.node) ? [i] : [])));
        for (const i of removed) {
            if (type === 'splat') return 'It places the splat: move the splat to another node first';
            const uses = usedBy(doc, type, i);
            if (uses.length) return `Its ${type} ${i} is used by ${uses.join(', ')}`;
        }
        elementMaps[type] = dropMap(list.length, removed);
        elements[type] = list.filter((_, i) => !removed.has(i));
        elementIds[type] = (ids.elements[type] ?? []).filter((_, i) => !removed.has(i));
    }
    const nodeMap = dropMap(doc.nodes.length, gone);
    const nodes = doc.nodes.filter((_, i) => !gone.has(i));
    const next = rewrite(
        { ...doc, nodes, elements: elements as ExperienceSettingsV3['elements'] },
        {
            nodes: nodeMap,
            elements: elementMaps
        }
    );
    // a parent left with no children loses the empty list
    next.nodes = next.nodes.map((node) => {
        if (node.children?.length !== 0) return node;
        const { children: _, ...rest } = node;
        return rest;
    });
    return { doc: next, ids: { nodes: ids.nodes.filter((_, i) => !gone.has(i)), elements: elementIds } };
};

/**
 * Moves a node under another, or to the top level. Its local transform is kept, so it moves with
 * its new parent. Refused when the parent is the node or below it.
 *
 * @param scene - The document and its ids.
 * @param index - The node.
 * @param parent - The new parent's index, or -1.
 * @returns The scene, or a reason it can't be done.
 */
const setParent = ({ doc, ids }: Scene, index: number, parent: number): Scene | string => {
    if (parent >= 0 && subtree(doc, index).includes(parent)) return 'A node can’t go under itself';
    const old = parents(doc)[index];
    if (old === parent) return { doc, ids };
    const nodes = doc.nodes.slice();
    if (old >= 0) {
        const { children = [], ...rest } = nodes[old];
        const kept = children.filter((c) => c !== index);
        nodes[old] = kept.length ? { ...rest, children: kept } : rest;
    }
    if (parent >= 0) nodes[parent] = { ...nodes[parent], children: [...(nodes[parent].children ?? []), index] };
    return { doc: { ...doc, nodes }, ids };
};

/**
 * Adds a camera on a node at a pose in that node's space. A scene's first camera becomes its
 * start camera.
 *
 * @param scene - The document and its ids.
 * @param node - The node.
 * @param pose - Position, look-at point and fov.
 * @returns The scene and the new camera's id.
 */
const addCamera = ({ doc, ids }: Scene, node: number, pose: CameraPose) => {
    const cameras = doc.elements?.camera ?? [];
    const camera = { name: `Camera ${cameras.length}`, node, ...pose };
    const id = newId();
    const next: ExperienceSettingsV3 = {
        ...doc,
        elements: { ...doc.elements, camera: [...cameras, camera] }
    };
    if (cameras.length === 0) next.start = { ...doc.start, camera: 0 };
    return {
        scene: {
            doc: next,
            ids: { ...ids, elements: { ...ids.elements, camera: [...(ids.elements.camera ?? []), id] } }
        },
        id
    };
};

/**
 * Deletes an element. Refused for the splat, and for an element the start or an animation uses.
 *
 * @param scene - The document and its ids.
 * @param type - The element type.
 * @param index - The element.
 * @returns The scene, or a reason it can't be done.
 */
const deleteElement = ({ doc, ids }: Scene, type: string, index: number): Scene | string => {
    if (type === 'splat') return 'The scene’s splat can’t be deleted';
    const uses = usedBy(doc, type, index);
    if (uses.length) return `It is used by ${uses.join(', ')}`;
    const list = (doc.elements as Record<string, unknown[]>)[type] ?? [];
    const kept = list.filter((_, i) => i !== index);
    const elements = { ...doc.elements } as Record<string, unknown[]>;
    if (kept.length) elements[type] = kept;
    else delete elements[type];
    const next = rewrite(
        { ...doc, elements: elements as ExperienceSettingsV3['elements'] },
        {
            elements: { [type]: dropMap(list.length, new Set([index])) }
        }
    );
    const elementIds = { ...ids.elements, [type]: (ids.elements[type] ?? []).filter((_, i) => i !== index) };
    return { doc: next, ids: { ...ids, elements: elementIds } };
};

export type { IdTable, Scene, Selection };
export { ELEMENT_TYPES, addCamera, addNode, deleteElement, deleteNode, indexOf, makeIds, parents, setParent, subtree };
