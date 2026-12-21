// Structural edits to the document: adding, deleting and reparenting nodes and elements. The
// format refers to nodes, elements and animations by index, so every edit that moves an index
// rewrites the references to it, and Studio's id side table moves with the entries, so a selection
// (and undo) follows an entry when its index changes. Deleting an element takes the tracks that
// animate it. Every function returns a new document and table and
// shares what it didn't change, as applySettings expects.

import { aimOrder, DEFAULT_CAMERA_FOV, isKeyed, MAX_VOLUME_SHAPES } from '@playcanvas/supersplat-viewer/settings';
import type {
    Animation,
    CameraPose,
    Collision,
    Effect,
    ExperienceSettingsV3,
    GsplatAsset
} from '@playcanvas/supersplat-viewer/settings';
import { Mat4, Vec3 } from 'playcanvas';

import { cameraPose, poseSpace, withCameraPose } from './camera-pose';
import type { CollisionFile } from './collision-files';
import { EFFECT_TYPES } from './effect';
import type { EffectType } from './effect';
import { elementLabel } from './names';
import { carryPoint, localTransform, restTransform, worldMatrix } from './transform';
import { makeVolumeSize, VOLUME_SHAPES, volumeRadius } from './volume';
import type { ShapeType } from './volume';

/** An animation's ids: its own, each track's, and each track's keys', parallel to `times`. */
type AnimationIds = { id: string; tracks: { id: string; keys: string[] }[] };

/** Internal ids, parallel to the document's tables: never saved. */
type IdTable = {
    nodes: string[];
    elements: Record<string, string[]>;
    animations: AnimationIds[];
};

type Scene = { doc: ExperienceSettingsV3; ids: IdTable };

/** What can be selected: the scene, a node, an element, an animation, or one of its tracks, by id. */
type Selection =
    | { kind: 'scene' }
    | { kind: 'node'; id: string }
    | { kind: 'element'; type: string; id: string }
    | { kind: 'animation'; id: string }
    | { kind: 'track'; animation: string; id: string };

let counter = 0;
const newId = () => `e${++counter}`;

// the element types with a node, which the outliner shows under it
const ELEMENT_TYPES = ['splat', 'camera', 'annotation', 'sound', 'collision', 'volume', 'effect'] as const;

/** The element types placed by a node, its components, in the order the inspector lists them. */
const COMPONENT_TYPES = ELEMENT_TYPES.filter((type) => type !== 'effect');

/** Fresh ids for an animation, its tracks and their keys. */
const makeAnimationIds = (animation: Animation): AnimationIds => ({
    id: newId(),
    tracks: animation.tracks.map((track) => ({ id: newId(), keys: isKeyed(track) ? track.keyframes.times.map(newId) : [] }))
});

/** Fresh ids for every node, element, animation, track and key of a document. */
const makeIds = (doc: ExperienceSettingsV3): IdTable => ({
    nodes: doc.nodes.map(newId),
    elements: Object.fromEntries(
        Object.entries(doc.elements ?? {}).map(([type, list]) => [type, (list as unknown[]).map(newId)])
    ),
    animations: (doc.animations ?? []).map(makeAnimationIds)
});

/**
 * The animation ids after an edit that set values in the animations rather than through the key
 * operations: entries whose shape still matches keep their ids, the rest get fresh ones.
 *
 * @param ids - The ids before.
 * @param doc - The document after.
 * @returns The ids, the same table when nothing changed shape.
 */
const syncAnimationIds = (ids: IdTable, doc: ExperienceSettingsV3): IdTable => {
    const animations = (doc.animations ?? []).map((animation, a) => {
        const old = ids.animations[a];
        if (!old) return makeAnimationIds(animation);
        const tracks = animation.tracks.map((track, t) => {
            const kept = old.tracks[t];
            const times = isKeyed(track) ? track.keyframes.times : [];
            return kept?.keys.length === times.length ? kept : { id: kept?.id ?? newId(), keys: times.map(newId) };
        });
        return tracks.length === old.tracks.length && tracks.every((t, i) => t === old.tracks[i])
            ? old
            : { ...old, tracks };
    });
    return animations.length === ids.animations.length && animations.every((a, i) => a === ids.animations[i])
        ? ids
        : { ...ids, animations };
};

/** The index of a node, element, animation or track (in its animation) id, or -1. */
const indexOf = (ids: IdTable, selection: Selection) => {
    if (selection.kind === 'node') return ids.nodes.indexOf(selection.id);
    if (selection.kind === 'element') return ids.elements[selection.type]?.indexOf(selection.id) ?? -1;
    if (selection.kind === 'animation') return ids.animations.findIndex((a) => a.id === selection.id);
    if (selection.kind === 'track') {
        const tracks = ids.animations.find((a) => a.id === selection.animation)?.tracks ?? [];
        return tracks.findIndex((t) => t.id === selection.id);
    }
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

/**
 * The volume a node places a shape of, and which shape, or null.
 *
 * @param doc - The document.
 * @param node - The node.
 * @returns The volume's index and the shape's.
 */
const shapeOn = (doc: ExperienceSettingsV3, node: number) => {
    const volumes = doc.elements?.volume ?? [];
    for (let volume = 0; volume < volumes.length; volume++) {
        const shape = volumes[volume].shapes.findIndex((s) => s.node === node);
        if (shape >= 0) return { volume, shape };
    }
    return null;
};

// The effects acting in volumes being removed, which go with them
const effectsIn = (doc: ExperienceSettingsV3, volumes: Set<number>) =>
    new Set((doc.elements?.effect ?? []).flatMap((effect, i) => (volumes.has(effect.volume) ? [i] : [])));

// Old index to new index, -1 for a removed entry, for a table that drops `removed` entries
const dropMap = (length: number, removed: Set<number>) => {
    let next = 0;
    return Array.from({ length }, (_, i) => (removed.has(i) ? -1 : next++));
};

type Maps = { nodes?: number[]; elements?: Record<string, number[]>; animations?: number[] };

// an action naming something removed: an animation, camera, annotation or sound, or a set's target
const orphaned = (value: unknown) => {
    if (!value || typeof value !== 'object' || !('action' in value)) return false;
    const { animation, camera, annotation, sound, target } = value as Record<string, unknown>;
    return [animation, camera, annotation, sound, ...Object.values(target ?? {})].includes(-1);
};

// keys naming a table other than by its name: a camera's takeover and bounds, and the node a splat
// reveals from
const ALIASES: Record<string, string> = { takeover: 'camera', bounds: 'volume', from: 'node' };

// The keys that hold an index into a table Studio renumbers: `node` into nodes, an element type
// into its element table (`camera` in `start`, in track targets and annotations, `volume` in
// effects, a camera's `takeover` and `bounds`, and so on), `animation` into animations. An action
// naming something removed goes with it, as does a takeover, bounds, reveal's node, move's pivot or
// annotation's camera naming one (and the annotation's view, which needs its camera). Asset keys (`gsplat`, `image`, `audio`, ...) are untouched, as is `start.animations`, which
// the animation edits rewrite themselves
const remapRefs = (value: unknown, maps: Maps, key?: string): unknown => {
    if (typeof value === 'number' && key !== undefined) {
        const table = ALIASES[key] ?? key;
        const map = table === 'node' ? maps.nodes : table === 'animation' ? maps.animations : maps.elements?.[table];
        return map ? map[value] : value;
    }
    if (Array.isArray(value)) {
        // a node's children, and an effect's splats, are lists of indices
        if (key === 'children' && maps.nodes) return value.map((i) => maps.nodes![i]).filter((i) => i >= 0);
        if (key === 'splats' && maps.elements?.splat) {
            return value.map((i) => maps.elements!.splat[i]).filter((i) => i >= 0);
        }
        return value.map((v) => remapRefs(v, maps)).filter((v) => !orphaned(v));
    }
    if (value && typeof value === 'object') {
        const annotation = 'title' in value;
        // a move whose pivot is removed keeps on, moving nothing
        const effect = 'volume' in value && 'type' in value;
        const entries = Object.entries(value).map(([k, v]): [string, unknown] => [k, remapRefs(v, maps, k)]);
        const unframed = annotation && entries.some(([k, v]) => k === 'camera' && v === -1);
        return Object.fromEntries(
            entries.filter(
                ([k, v]) =>
                    !(v === -1 && (k in ALIASES || (annotation && k === 'camera') || (effect && k === 'node'))) &&
                    !(unframed && k === 'view')
            )
        );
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

// Drops splat assets no splat shows any more, renumbering the splats' references to the rest.
// The files stay in the folder
const pruneGsplats = (doc: ExperienceSettingsV3): ExperienceSettingsV3 => {
    const assets = doc.assets.gsplat ?? [];
    const used = new Set((doc.elements?.splat ?? []).map((s) => s.gsplat));
    if (assets.every((_, i) => used.has(i))) return doc;
    const map = dropMap(assets.length, new Set(assets.flatMap((_, i) => (used.has(i) ? [] : [i]))));
    const gsplat = assets.filter((_, i) => used.has(i));
    const next: ExperienceSettingsV3 = { ...doc, assets: { ...doc.assets, gsplat } };
    if (!gsplat.length) delete next.assets.gsplat;
    if (doc.elements?.splat) {
        next.elements = { ...doc.elements, splat: doc.elements.splat.map((s) => ({ ...s, gsplat: map[s.gsplat] })) };
    }
    return next;
};

/** Whether the start camera is an element: deleting it is refused. */
const isStartCamera = (doc: ExperienceSettingsV3, type: string, index: number) =>
    type === 'camera' && doc.start?.camera === index;

// The tracks animating removed elements go, with their ids; the rest keep their indices into the
// element tables, which rewrite renumbers. Animations left with no tracks stay
const dropTracks = ({ doc, ids }: Scene, removed: Record<string, Set<number>>): Scene => {
    const hits = (target: object) =>
        Object.entries(target).some(([type, i]) => removed[type]?.has(i as number) ?? false);
    if (!(doc.animations ?? []).some((a) => a.tracks.some((t) => hits(t.target)))) return { doc, ids };
    const animations = doc.animations!.map((a) =>
        a.tracks.some((t) => hits(t.target)) ? { ...a, tracks: a.tracks.filter((t) => !hits(t.target)) } : a
    );
    const animationIds = ids.animations.map((a, i) =>
        animations[i] === doc.animations![i]
            ? a
            : { ...a, tracks: a.tracks.filter((_, t) => !hits(doc.animations![i].tracks[t].target)) }
    );
    return { doc: { ...doc, animations }, ids: { ...ids, animations: animationIds } };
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
 * Deletes a node, the nodes below it, the elements on them and the tracks animating those.
 * Refused when that would take the start camera.
 *
 * @param scene - The document and its ids.
 * @param index - The node.
 * @returns The scene, or a reason it can't be done.
 */
const deleteNode = (scene: Scene, index: number): Scene | string => {
    const gone = new Set(subtree(scene.doc, index));
    // a node looking at one that goes looks at nothing, keeping its turn
    scene.doc.nodes.forEach((node, i) => {
        if (!gone.has(i) && node.lookAt && gone.has(node.lookAt.node)) scene = setLookAt(scene, i, null).scene;
    });
    const removedByType: Record<string, Set<number>> = {};
    for (const [type, list] of Object.entries(scene.doc.elements ?? {}) as [string, { node?: number }[]][]) {
        removedByType[type] = new Set(list.flatMap((e, i) => (e.node !== undefined && gone.has(e.node) ? [i] : [])));
        for (const i of removedByType[type]) {
            if (isStartCamera(scene.doc, type, i)) return `Its camera ${i} is the start camera`;
        }
    }
    // a volume goes with all its shapes' nodes; one that keeps some loses the others
    const volumes = scene.doc.elements?.volume ?? [];
    volumes.forEach((volume, i) => {
        if (volume.shapes.every((shape) => gone.has(shape.node))) removedByType.volume.add(i);
    });
    // a volume's effects go with it
    if (removedByType.volume?.size) {
        removedByType.effect = new Set([
            ...(removedByType.effect ?? []),
            ...effectsIn(scene.doc, removedByType.volume)
        ]);
    }
    if (volumes.some((volume) => volume.shapes.some((shape) => gone.has(shape.node)))) {
        const volume = volumes.map((v) =>
            v.shapes.some((shape) => gone.has(shape.node))
                ? { ...v, shapes: v.shapes.filter((shape) => !gone.has(shape.node)) }
                : v
        );
        scene = { ...scene, doc: { ...scene.doc, elements: { ...scene.doc.elements, volume } } };
    }
    const { doc, ids } = dropTracks(scene, removedByType);
    const elementMaps: Record<string, number[]> = {};
    const elements: Record<string, unknown[]> = {};
    const elementIds: Record<string, string[]> = {};
    for (const [type, list] of Object.entries(doc.elements ?? {}) as [string, { node?: number }[]][]) {
        const removed = removedByType[type];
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
    return {
        doc: pruneGsplats(next),
        ids: { ...ids, nodes: ids.nodes.filter((_, i) => !gone.has(i)), elements: elementIds }
    };
};

// A volume's name in a message: its own, else its node's
const volumeLabel = (doc: ExperienceSettingsV3, index: number) => elementLabel(doc, 'volume', index);

/**
 * Moves a node under a parent, or to the top level, before a sibling or after the last. It stays
 * where it is in the world: its local transform is rewritten for the new parent. The top level is
 * ordered by index, so placing a node there renumbers nodes, and every reference follows. A
 * volume's shape moved onto another volume's node joins that volume; a volume left with no shapes
 * goes, with its effects. Refused when the parent is the node or below it, or a shape would leave
 * every volume or join a full one.
 *
 * @param scene - The document and its ids.
 * @param index - The node.
 * @param parent - The new parent's index, or -1 for the top level.
 * @param before - The sibling it goes before, or null for after the last.
 * @returns The scene, or a reason it can't be done.
 */
const moveNode = (scene: Scene, index: number, parent: number, before: number | null = null): Scene | string => {
    const moved = moveNodeOnly(scene, index, parent, before);
    // a node can't end up below a node looking at it, which turning would move it
    if (typeof moved !== 'string' && !aimsHold(moved.doc)) {
        return 'A node looking at it would turn it: it can’t go below a node that looks at it';
    }
    // the annotations keep the tree's order
    return typeof moved === 'string' ? moved : sortAnnotations(moved);
};

const moveNodeOnly = ({ doc, ids }: Scene, index: number, parent: number, before: number | null): Scene | string => {
    if (parent >= 0 && subtree(doc, index).includes(parent)) return 'A node can’t go under itself';
    if (before === index) return { doc, ids };
    const parentOf = parents(doc);
    const old = parentOf[index];
    // a shape changing volume: the one it joins
    const from = old !== parent ? shapeOn(doc, index) : null;
    const volumes = doc.elements?.volume ?? [];
    const into = from ? volumes.findIndex((v) => v.node === parent) : -1;
    if (from && into < 0) return 'A shape goes under a volume’s node';
    if (from && volumes[into].shapes.length >= MAX_VOLUME_SHAPES) {
        return `${volumeLabel(doc, into)} has ${MAX_VOLUME_SHAPES} shapes, the most a volume has`;
    }
    const nodes = doc.nodes.slice();
    if (old !== parent) {
        const transform = localTransform(worldMatrix(doc, index, parentOf), worldMatrix(doc, parent, parentOf));
        nodes[index] = { ...nodes[index], transform };
    }
    if (old >= 0) {
        const { children = [], ...rest } = nodes[old];
        const kept = children.filter((c) => c !== index);
        nodes[old] = kept.length ? { ...rest, children: kept } : rest;
    }
    const place = (list: number[]) => {
        const at = before === null ? -1 : list.indexOf(before);
        list.splice(at < 0 ? list.length : at, 0, index);
        return list;
    };
    if (parent >= 0) {
        nodes[parent] = {
            ...nodes[parent],
            children: place((nodes[parent].children ?? []).filter((c) => c !== index))
        };
        if (from) {
            // the shape leaves its volume for the other; its old volume, if left empty, goes
            const next = volumes.slice();
            const shape = next[from.volume].shapes[from.shape];
            next[from.volume] = {
                ...next[from.volume],
                shapes: next[from.volume].shapes.filter((_, j) => j !== from.shape)
            };
            next[into] = { ...next[into], shapes: [...next[into].shapes, shape] };
            const moved: Scene = { doc: { ...doc, nodes, elements: { ...doc.elements, volume: next } }, ids };
            return next[from.volume].shapes.length ? moved : deleteElement(moved, 'volume', from.volume);
        }
        return JSON.stringify(nodes) === JSON.stringify(doc.nodes) ? { doc, ids } : { doc: { ...doc, nodes }, ids };
    }
    // the top level, in its new order, takes the slots its nodes have in the array
    const top = place(nodes.flatMap((_, i) => (i !== index && parentOf[i] === -1 ? [i] : [])));
    const slots = [...top].sort((a, b) => a - b);
    const order = nodes.map((_, i) => i);
    top.forEach((node, k) => (order[slots[k]] = node));
    if (order.every((o, i) => o === i)) {
        return JSON.stringify(nodes) === JSON.stringify(doc.nodes) ? { doc, ids } : { doc: { ...doc, nodes }, ids };
    }
    const map: number[] = [];
    order.forEach((from, to) => (map[from] = to));
    return {
        doc: rewrite({ ...doc, nodes: order.map((i) => nodes[i]) }, { nodes: map }),
        ids: { ...ids, nodes: order.map((i) => ids.nodes[i]) }
    };
};

/**
 * Moves an element to another node. Elements have no position of their own, so they go where the
 * node puts them, a camera or an annotation to the node's transform (a camera not onto a node that
 * has one); an annotation's view stays where it is in the world.
 *
 * @param scene - The document and its ids.
 * @param type - The element type.
 * @param index - The element.
 * @param node - The node it goes on.
 * @returns The scene.
 */
const moveElement = ({ doc, ids }: Scene, type: string, index: number, node: number): Scene => {
    const list = ((doc.elements as Record<string, { node?: number }[]> | undefined)?.[type] ?? []).slice();
    const element = list[index];
    // a volume's shapes are on its node's children, so it stays on its node
    if (!element || element.node === undefined || element.node === node || type === 'volume') return { doc, ids };
    const parentOf = parents(doc);
    const from = worldMatrix(doc, element.node, parentOf);
    const to = worldMatrix(doc, node, parentOf);
    const carry = (point: readonly number[]) => carryPoint(point, from, to);
    // a camera is at its node's transform, so it takes the new node's place, and a node has one
    if (type === 'camera' && doc.elements?.camera?.some((c) => c.node === node)) return { doc, ids };
    let moved: Record<string, unknown> = { ...element, node };
    // an annotation's view stays where it is in the world
    const view =
        type === 'annotation' ? (element as { view?: { position: number[]; target: number[] } }).view : undefined;
    if (view) moved = { ...moved, view: { ...view, position: carry(view.position), target: carry(view.target) } };
    list[index] = moved;
    const next: ExperienceSettingsV3 = {
        ...doc,
        elements: { ...doc.elements, [type]: list } as ExperienceSettingsV3['elements']
    };
    return type === 'annotation' ? sortAnnotations({ doc: next, ids }) : { doc: next, ids };
};

/**
 * Adds a camera on a node, at the node's transform. A scene's first camera becomes its start
 * camera.
 *
 * @param scene - The document and its ids.
 * @param node - The node, which has no camera.
 * @param lens - Its fov, and the distance ahead to its focus point.
 * @returns The scene and the new camera's id.
 */
const addCamera = ({ doc, ids }: Scene, node: number, lens: { fov: number; focus: number }) => {
    const cameras = doc.elements?.camera ?? [];
    // unnamed: it's called what its node is
    const camera = { node, fov: lens.fov, focus: lens.focus };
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
 * Where something added goes: on a new node under `parent` (-1 for the top level), or on an
 * existing `node`.
 */
type Placement = { parent: number } | { node: number };

// The nodes with a new one under a parent (-1 for the top level)
const withChild = (nodes: ExperienceSettingsV3['nodes'], parent: number, child: number) => {
    if (parent < 0) return nodes;
    const next = nodes.slice();
    next[parent] = { ...next[parent], children: [...(next[parent].children ?? []), child] };
    return next;
};

/**
 * Adds a splat on a new node named after it, or on an existing node. An asset with the same file
 * is shared.
 *
 * @param scene - The document and its ids.
 * @param asset - The splat's file.
 * @param place - Where it goes; a new top-level node when omitted.
 * @returns The scene and the id of the node it is on.
 */
const addSplat = ({ doc, ids }: Scene, asset: GsplatAsset, place: Placement = { parent: -1 }) => {
    const assets = doc.assets.gsplat ?? [];
    const found = assets.findIndex((a) => a.url === asset.url && a.format === asset.format);
    const gsplat = found >= 0 ? found : assets.length;
    const onNode = 'node' in place;
    const node = onNode ? place.node : doc.nodes.length;
    const splats = doc.elements?.splat ?? [];
    const nodeId = onNode ? ids.nodes[node] : newId();
    return {
        scene: {
            doc: {
                ...doc,
                assets: found >= 0 ? doc.assets : { ...doc.assets, gsplat: [...assets, asset] },
                nodes: onNode
                    ? doc.nodes
                    : withChild([...doc.nodes, { name: asset.name ?? `Node ${node}` }], place.parent, node),
                elements: { ...doc.elements, splat: [...splats, { node, gsplat }] }
            },
            ids: {
                ...ids,
                nodes: onNode ? ids.nodes : [...ids.nodes, nodeId],
                elements: { ...ids.elements, splat: [...(ids.elements.splat ?? []), newId()] }
            }
        },
        id: nodeId
    };
};

/**
 * Adds a sound playing a file, heard in 3D up to `distance` from its node: on a new node named
 * after the file, under a parent at a position in the parent's space, or on an existing node. It
 * loops and plays from the start, and an asset with the same file is shared.
 *
 * @param scene - The document and its ids.
 * @param asset - The file, and the name of a new node.
 * @param distance - How far it's heard, in its node's space.
 * @param place - Where it goes: under a parent at a position, or on a node.
 * @returns The scene and the new sound's id.
 */
const addSound = (
    { doc, ids }: Scene,
    asset: { url: string; name: string },
    distance: number,
    place: { parent: number; position: [number, number, number] } | { node: number }
) => {
    const audio = doc.assets.audio ?? [];
    const found = audio.findIndex((a) => a.url === asset.url);
    const onNode = 'node' in place;
    const node = onNode ? place.node : doc.nodes.length;
    const id = newId();
    return {
        scene: {
            doc: {
                ...doc,
                assets: found >= 0 ? doc.assets : { ...doc.assets, audio: [...audio, { url: asset.url }] },
                nodes: onNode
                    ? doc.nodes
                    : withChild(
                          [...doc.nodes, { name: asset.name, transform: { position: place.position } }],
                          place.parent,
                          node
                      ),
                elements: {
                    ...doc.elements,
                    sound: [
                        ...(doc.elements?.sound ?? []),
                        {
                            node,
                            audio: found >= 0 ? found : audio.length,
                            gain: 1,
                            loop: true,
                            autoplay: true,
                            // to the millimetre, and never nothing
                            distance: Math.max(Math.round(distance * 1000) / 1000, 0.001)
                        }
                    ]
                }
            },
            ids: {
                ...ids,
                nodes: onNode ? ids.nodes : [...ids.nodes, newId()],
                elements: { ...ids.elements, sound: [...(ids.elements.sound ?? []), id] }
            }
        },
        id
    };
};

/**
 * Points the scene's collision at a file, adding the file to its table unless it's there. A scene
 * has one collision: one it has keeps its node and name; otherwise a new one goes on a node, or
 * on a new node named Collision at its parent's origin, as a collision file is in the scene's space.
 *
 * @param scene - The document and its ids.
 * @param file - The file: a voxel pair's .voxel.json, or a mesh.
 * @param place - Where a new collision goes.
 * @returns The scene and the collision's id.
 */
const setCollision = ({ doc, ids }: Scene, file: CollisionFile, place: Placement) => {
    const table = doc.assets[file.kind] ?? [];
    const found = table.findIndex((a) => a.url === file.url);
    const assets = found >= 0 ? doc.assets : { ...doc.assets, [file.kind]: [...table, { url: file.url }] };
    const asset = found >= 0 ? found : table.length;
    const on = (node: number): Collision => (file.kind === 'voxel' ? { node, voxel: asset } : { node, mesh: asset });
    const current = doc.elements?.collision?.[0];
    if (current) {
        const { name, node } = current;
        const collision = name === undefined ? on(node) : { name, ...on(node) };
        return {
            scene: { doc: { ...doc, assets, elements: { ...doc.elements, collision: [collision] } }, ids },
            id: ids.elements.collision![0]
        };
    }
    const onNode = 'node' in place;
    const node = onNode ? place.node : doc.nodes.length;
    const id = newId();
    return {
        scene: {
            doc: {
                ...doc,
                assets,
                nodes: onNode ? doc.nodes : withChild([...doc.nodes, { name: 'Collision' }], place.parent, node),
                elements: { ...doc.elements, collision: [on(node)] }
            },
            ids: {
                ...ids,
                nodes: onNode ? ids.nodes : [...ids.nodes, newId()],
                elements: { ...ids.elements, collision: [id] }
            }
        },
        id
    };
};

/**
 * Shows an image as the skybox, adding the file to the image table unless it's there. A skybox
 * shown already keeps its rotation, brightness and contrast.
 *
 * @param scene - The document and its ids.
 * @param url - The image's url: an equirect RGBP .webp.
 * @returns The scene.
 */
const setSkybox = ({ doc, ids }: Scene, url: string): Scene => {
    const table = doc.assets.image ?? [];
    const found = table.findIndex((a) => a.url === url);
    const assets = found >= 0 ? doc.assets : { ...doc.assets, image: [...table, { url }] };
    const was = doc.background.skybox;
    const skybox = {
        type: 'image' as const,
        image: found >= 0 ? found : table.length,
        rotation: was?.rotation ?? 0,
        brightness: was?.brightness ?? 1,
        contrast: was?.contrast ?? 1
    };
    return { doc: { ...doc, assets, background: { ...doc.background, skybox } }, ids };
};

/**
 * Adds a camera on a new node of its own under a parent, named for it, the node at a pose.
 *
 * @param scene - The document and its ids.
 * @param parent - Its node's parent, or -1 for the top level.
 * @param pose - Its pose, in the parent's space.
 * @returns The scene and the new camera's id.
 */
const addCameraNode = (scene: Scene, parent: number, pose: CameraPose) => {
    const { doc, ids } = scene;
    const node = doc.nodes.length;
    const name = `Camera ${doc.elements?.camera?.length ?? 0}`;
    const added = addCamera(
        {
            doc: { ...doc, nodes: withChild([...doc.nodes, { name }], parent, node) },
            ids: { ...ids, nodes: [...ids.nodes, newId()] }
        },
        node,
        { fov: pose.fov, focus: 1 }
    );
    const index = added.scene.doc.elements!.camera!.length - 1;
    return { scene: { ...added.scene, doc: withCameraPose(added.scene.doc, index, pose) }, id: added.id };
};

type Point = [number, number, number];

/**
 * A camera's pose in a node's space, as an annotation on that node is seen.
 *
 * @param doc - The document.
 * @param camera - The camera.
 * @param node - The node.
 * @returns The pose, or undefined for a camera that doesn't exist.
 */
const cameraPoseIn = (doc: ExperienceSettingsV3, camera: number, node: number): CameraPose | undefined => {
    const pose = cameraPose(doc, camera);
    if (!pose) return undefined;
    const parentOf = parents(doc);
    const from = worldMatrix(doc, poseSpace(doc, camera), parentOf);
    const to = worldMatrix(doc, node, parentOf);
    return { position: carryPoint(pose.position, from, to), lookAt: carryPoint(pose.lookAt, from, to), fov: pose.fov };
};

/**
 * The annotations in the tree's order, depth first, so their numbers and the visitor's next and
 * previous follow the Scene Manager. What names an annotation follows it.
 *
 * @param scene - The document and its ids.
 * @returns The scene.
 */
const sortAnnotations = ({ doc, ids }: Scene): Scene => {
    const list = doc.elements?.annotation;
    if (!list || list.length < 2) return { doc, ids };
    const parentOf = parents(doc);
    const order: number[] = [];
    const visit = (node: number) => {
        order.push(node);
        for (const child of doc.nodes[node].children ?? []) visit(child);
    };
    doc.nodes.forEach((_, i) => parentOf[i] === -1 && visit(i));
    const rank = new Map(order.map((node, k) => [node, k]));
    const sorted = list
        .map((_, i) => i)
        .sort((a, b) => (rank.get(list[a].node) ?? 0) - (rank.get(list[b].node) ?? 0) || a - b);
    if (sorted.every((from, to) => from === to)) return { doc, ids };
    const map: number[] = [];
    sorted.forEach((from, to) => (map[from] = to));
    const next = rewrite(
        { ...doc, elements: { ...doc.elements, annotation: sorted.map((i) => list[i]) } },
        {
            elements: { annotation: map }
        }
    );
    const annotationIds = ids.elements.annotation ?? [];
    return {
        doc: next,
        ids: { ...ids, elements: { ...ids.elements, annotation: sorted.map((i) => annotationIds[i]) } }
    };
};

/**
 * Adds an annotation on a node of its own, at a point, seen from a view, both in world space. It
 * goes under the parent's group of annotations, sharing the camera they share, so their settings
 * are one camera's; the parent's first makes the group: a node "Annotations" with the camera on a
 * node "Camera" at the start camera's pose (where Reset returns; else at the view), orbiting,
 * arriving by a blend.
 *
 * @param scene - The document and its ids.
 * @param parent - The node whose group it joins: the splat's it was put on.
 * @param position - Where it is, in world space.
 * @param view - Where it's seen from: the eye and the point looked at, in world space.
 * @returns The scene and the new annotation's id.
 */
const addAnnotation = (
    scene: Scene,
    parent: number,
    position: readonly number[],
    view: { position: Point; target: Point }
) => {
    let { doc, ids } = scene;
    const parentOf = parents(doc);
    const annotations = doc.elements?.annotation ?? [];
    // the group: a child of the parent whose annotations share a camera
    const sharing = annotations.find((a) => a.view && a.camera !== undefined && parentOf[parentOf[a.node]] === parent);
    let group = sharing ? parentOf[sharing.node] : -1;
    let camera = sharing?.camera;
    if (group < 0 || camera === undefined) {
        const added = addNode({ doc, ids }, parent);
        group = added.scene.doc.nodes.length - 1;
        const nodes = added.scene.doc.nodes.slice();
        nodes[group] = { name: 'Annotations' };
        doc = { ...added.scene.doc, nodes };
        ids = added.scene.ids;
        const start = doc.start?.camera;
        const toGroup = (point: readonly number[]) =>
            carryPoint(point, new Mat4(), worldMatrix(doc, group, parents(doc)));
        const pose = (start === undefined ? undefined : cameraPoseIn(doc, start, group)) ?? {
            position: toGroup(view.position),
            lookAt: toGroup(view.target),
            fov: DEFAULT_CAMERA_FOV
        };
        const withCamera = addCameraNode({ doc, ids }, group, pose).scene;
        camera = withCamera.doc.elements!.camera!.length - 1;
        const cameras = withCamera.doc.elements!.camera!.slice();
        cameras[camera] = { ...cameras[camera], controls: { mode: 'orbit' }, transition: { type: 'blend' } };
        const named = withCamera.doc.nodes.slice();
        named[cameras[camera].node] = { ...named[cameras[camera].node], name: 'Camera' };
        doc = { ...withCamera.doc, nodes: named, elements: { ...withCamera.doc.elements, camera: cameras } };
        ids = withCamera.ids;
    }
    // its node, at the point in the group's space; its view in the node's, which only moves
    const local = carryPoint(position, new Mat4(), worldMatrix(doc, group, parents(doc)));
    const inNode = (point: readonly number[]) => {
        const p = carryPoint(point, new Mat4(), worldMatrix(doc, group, parents(doc)));
        return p.map((v, i) => Math.round((v - local[i]) * 1e4) / 1e4 || 0) as Point;
    };
    const node = doc.nodes.length;
    const nodeId = newId();
    const nodes = withChild([...doc.nodes, { transform: { position: local } }], group, node);
    const id = newId();
    const annotation = {
        node,
        title: '',
        text: '',
        camera,
        view: { position: inNode(view.position), target: inNode(view.target) }
    };
    const added: Scene = {
        doc: {
            ...doc,
            nodes,
            elements: { ...doc.elements, annotation: [...(doc.elements?.annotation ?? []), annotation] }
        },
        ids: {
            ...ids,
            nodes: [...ids.nodes, nodeId],
            elements: { ...ids.elements, annotation: [...(ids.elements.annotation ?? []), id] }
        }
    };
    return { scene: sortAnnotations(added), id };
};

/**
 * Gives an annotation a camera of its own, so its settings (its orbit limits, say) can differ from
 * the camera it shares: a copy of that camera, but for its name, on a node under the annotation's
 * at its view, which it no longer needs.
 *
 * @param scene - The document and its ids.
 * @param index - The annotation, which has a view.
 * @returns The scene and the new camera's id.
 */
const ownCamera = (scene: Scene, index: number) => {
    const annotation = scene.doc.elements?.annotation?.[index];
    const shared = annotation?.camera === undefined ? undefined : scene.doc.elements?.camera?.[annotation.camera];
    if (!annotation?.view || !shared) return null;
    const { view, ...rest } = annotation;
    const pose = { position: view.position, lookAt: view.target, fov: view.fov ?? shared.fov };
    const added = addCameraNode(scene, annotation.node, pose);
    const { doc } = added.scene;
    const cameras = doc.elements!.camera!.slice();
    const camera = cameras.length - 1;
    const { name: _name, node: _node, fov: _fov, focus: _focus, ...settings } = shared;
    cameras[camera] = { ...cameras[camera], ...settings };
    const nodes = doc.nodes.slice();
    const cameraNode = cameras[camera].node;
    nodes[cameraNode] = { ...nodes[cameraNode], name: `${annotation.title || 'Annotation'} view` };
    const annotations = doc.elements!.annotation!.slice();
    annotations[index] = { ...rest, camera };
    return {
        scene: {
            ...added.scene,
            doc: { ...doc, nodes, elements: { ...doc.elements, camera: cameras, annotation: annotations } }
        },
        id: added.id
    };
};

const shapeLabel = (type: ShapeType) => VOLUME_SHAPES.find((s) => s.value === type)?.label ?? type;

/**
 * Adds a volume, with one shape on a child node at its centre the size of a sphere of a radius: on
 * a new node under a parent, at a position in the parent's space, or on an existing node.
 *
 * @param scene - The document and its ids.
 * @param shape - Its shape's kind.
 * @param radius - How big it is, in its node's space.
 * @param place - Where it goes: under a parent at a position, or on a node.
 * @returns The scene and the new volume's id.
 */
const addVolume = (
    { doc, ids }: Scene,
    shape: ShapeType,
    radius: number,
    place: { parent: number; position: [number, number, number] } | { node: number }
) => {
    const volumes = doc.elements?.volume ?? [];
    const onNode = 'node' in place;
    const node = onNode ? place.node : doc.nodes.length;
    const shapeNode = onNode ? doc.nodes.length : node + 1;
    let nodes = onNode
        ? doc.nodes
        : withChild(
              [...doc.nodes, { name: `Volume ${volumes.length}`, transform: { position: place.position } }],
              place.parent,
              node
          );
    nodes = withChild([...nodes, { name: shapeLabel(shape) }], node, shapeNode);
    const id = newId();
    return {
        scene: {
            doc: {
                ...doc,
                nodes,
                elements: {
                    ...doc.elements,
                    volume: [...volumes, { node, shapes: [{ node: shapeNode, ...makeVolumeSize(shape, radius) }] }]
                }
            },
            ids: {
                ...ids,
                nodes: [...ids.nodes, ...(onNode ? [] : [newId()]), newId()],
                elements: { ...ids.elements, volume: [...(ids.elements.volume ?? []), id] }
            }
        },
        id
    };
};

/**
 * Adds a volume of one box, given by its corners in a parent's space: on a new node named for it
 * at the box's centre, under the parent.
 *
 * @param scene - The document and its ids.
 * @param parent - The parent node, or -1 for the top level.
 * @param name - The new node's name.
 * @param box - The box's corners, in the parent's space.
 * @param box.min - Its lowest corner.
 * @param box.max - Its highest.
 * @returns The scene and the new volume's id.
 */
const addBoxVolume = (scene: Scene, parent: number, name: string, { min, max }: { min: number[]; max: number[] }) => {
    const tidy = (v: number) => Math.round(v * 1000) / 1000;
    const position = min.map((lo, i) => tidy((lo + max[i]) / 2)) as [number, number, number];
    const added = addVolume(scene, 'box', 1, { parent, position });
    const { doc } = added.scene;
    const volume = doc.elements!.volume!.at(-1)!;
    const halfExtents = min.map((lo, i) => tidy((max[i] - lo) / 2)) as [number, number, number];
    return {
        scene: {
            ...added.scene,
            doc: {
                ...doc,
                nodes: doc.nodes.map((n, i) => (i === volume.node ? { ...n, name } : n)),
                elements: {
                    ...doc.elements,
                    volume: [
                        ...doc.elements!.volume!.slice(0, -1),
                        { ...volume, shapes: [{ ...volume.shapes[0], halfExtents }] }
                    ]
                }
            }
        },
        id: added.id
    };
};

/**
 * Adds a shape to a volume, on a new child of its node at its centre, as big as its first shape.
 * Refused once it has `MAX_VOLUME_SHAPES`.
 *
 * @param scene - The document and its ids.
 * @param index - The volume.
 * @param shape - The shape's kind.
 * @returns The scene and the new shape's node's id, or a reason it can't be done.
 */
const addShape = ({ doc, ids }: Scene, index: number, shape: ShapeType) => {
    const volume = doc.elements?.volume?.[index];
    if (!volume) return 'No such volume';
    if (volume.shapes.length >= MAX_VOLUME_SHAPES) return `A volume has at most ${MAX_VOLUME_SHAPES} shapes`;
    const node = doc.nodes.length;
    const nodes = [...doc.nodes, { name: shapeLabel(shape) }];
    nodes[volume.node] = { ...nodes[volume.node], children: [...(nodes[volume.node].children ?? []), node] };
    const size = makeVolumeSize(shape, volumeRadius(volume.shapes[0]));
    const volumeList = doc.elements!.volume!.slice();
    volumeList[index] = { ...volume, shapes: [...volume.shapes, { node, ...size }] };
    const id = newId();
    return {
        scene: {
            doc: { ...doc, nodes, elements: { ...doc.elements, volume: volumeList } },
            ids: { ...ids, nodes: [...ids.nodes, id] }
        },
        id
    };
};

/**
 * Adds an effect acting in a volume, named for its type. A move gets a pivot of its own, a node
 * "Pivot" under the volume's node at its place, whose movement from there carries the gaussians.
 *
 * @param scene - The document and its ids.
 * @param volume - The volume's index.
 * @param type - The effect's type.
 * @returns The scene and the new effect's id.
 */
const addEffect = ({ doc, ids }: Scene, volume: number, type: EffectType) => {
    const id = newId();
    const name = EFFECT_TYPES.find((t) => t.value === type)?.label ?? type;
    let { nodes } = doc;
    let nodeIds = ids.nodes;
    const effect: Effect = { name, volume, type };
    const parent = doc.elements?.volume?.[volume]?.node;
    if (type === 'move' && parent !== undefined) {
        effect.node = nodes.length;
        nodes = withChild([...nodes, { name: 'Pivot' }], parent, nodes.length);
        nodeIds = [...nodeIds, newId()];
    }
    return {
        scene: {
            doc: {
                ...doc,
                nodes,
                elements: { ...doc.elements, effect: [...(doc.elements?.effect ?? []), effect] }
            },
            ids: { ...ids, nodes: nodeIds, elements: { ...ids.elements, effect: [...(ids.elements.effect ?? []), id] } }
        },
        id
    };
};

/**
 * Deletes an element and the tracks animating it; a volume takes its effects. Refused for the
 * start camera.
 *
 * @param scene - The document and its ids.
 * @param type - The element type.
 * @param index - The element.
 * @returns The scene, or a reason it can't be done.
 */
const deleteElement = (scene: Scene, type: string, index: number): Scene | string => {
    if (isStartCamera(scene.doc, type, index)) return 'It is the start camera';
    // a volume's shapes' nodes that hold nothing else, which go after it (an annotation's node too)
    let shapeNodes: string[] = [];
    if (type === 'volume') {
        // its effects first, from the last, so the indices left stay right
        const effects = [...effectsIn(scene.doc, new Set([index]))].sort((a, b) => b - a);
        for (const effect of effects) scene = deleteElement(scene, 'effect', effect) as Scene;
        const { doc } = scene;
        const lists = Object.values(doc.elements ?? {}) as { node?: number }[][];
        shapeNodes = (doc.elements?.volume?.[index]?.shapes ?? [])
            .filter(
                ({ node }) =>
                    !doc.nodes[node].children?.length && lists.flat().every((element) => element.node !== node)
            )
            .map(({ node }) => scene.ids.nodes[node]);
    }
    // an annotation's node, its own, holding nothing else, goes with it
    if (type === 'annotation') {
        const { doc } = scene;
        const node = doc.elements?.annotation?.[index]?.node;
        const lists = Object.values(doc.elements ?? {}) as { node?: number }[][];
        const alone =
            node !== undefined &&
            !doc.nodes[node]?.children?.length &&
            lists.flat().filter((element) => element.node === node).length === 1;
        if (alone) shapeNodes = [scene.ids.nodes[node]];
    }
    const { doc, ids } = dropTracks(scene, { [type]: new Set([index]) });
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
    let result: Scene = { doc: type === 'splat' ? pruneGsplats(next) : next, ids: { ...ids, elements: elementIds } };
    for (const id of shapeNodes) result = deleteNode(result, result.ids.nodes.indexOf(id)) as Scene;
    return result;
};

// --- look at ---

// Takes values off a node's tracks, in every animation: a track left writing nothing goes, with its
// ids. Returns the scene and how many tracks lost a value
const stripNodeValues = ({ doc, ids }: Scene, node: number, names: readonly string[]) => {
    let stripped = 0;
    const gone: boolean[][] = [];
    const animations = (doc.animations ?? []).map((animation, a) => {
        gone[a] = [];
        let changed = false;
        const tracks = animation.tracks.map((track, t) => {
            if (!isKeyed(track) || !('node' in track.target) || track.target.node !== node) return track;
            const entries = Object.entries(track.keyframes.values);
            const values = Object.fromEntries(entries.filter(([n]) => !names.includes(n)));
            if (Object.keys(values).length === entries.length) return track;
            stripped++;
            changed = true;
            gone[a][t] = Object.keys(values).length === 0;
            return { ...track, keyframes: { ...track.keyframes, values } };
        });
        return changed ? { ...animation, tracks: tracks.filter((_, t) => !gone[a][t]) } : animation;
    });
    if (!stripped) return { scene: { doc, ids }, stripped };
    const animationIds = ids.animations.map((entry, a) =>
        gone[a].some(Boolean) ? { ...entry, tracks: entry.tracks.filter((_, t) => !gone[a][t]) } : entry
    );
    return { scene: { doc: { ...doc, animations }, ids: { ...ids, animations: animationIds } }, stripped };
};

const nodeName = (doc: ExperienceSettingsV3, node: number) => doc.nodes[node]?.name ?? `Node ${node}`;

// Whether the nodes looking at others can turn: none looks at itself or below it, and none loops
const aimsHold = (doc: ExperienceSettingsV3) => {
    try {
        aimOrder(doc.nodes);
        return true;
    } catch {
        return false;
    }
};

/**
 * The nodes a node can look at, in the document's order: any but itself and those below it, and
 * none whose turning would loop.
 *
 * @param doc - The document.
 * @param node - The node.
 * @returns Their indices.
 */
const lookAtCandidates = (doc: ExperienceSettingsV3, node: number) =>
    doc.nodes.flatMap((_, i) => {
        if (i === node) return [];
        const nodes = doc.nodes.slice();
        nodes[node] = { ...nodes[node], lookAt: { ...nodes[node].lookAt, node: i } };
        return aimsHold({ ...doc, nodes }) ? [i] : [];
    });

/**
 * Gives a node a Look at, aimed at the first node it can look at, which the inspector then picks.
 *
 * @param scene - The document and its ids.
 * @param node - The node.
 * @returns The scene, and what else changed, to say; or why it can't.
 */
const addLookAt = (scene: Scene, node: number): { scene: Scene; message?: string } | string => {
    const [first] = lookAtCandidates(scene.doc, node);
    return first === undefined ? 'There is no other node for it to look at' : setLookAt(scene, node, first);
};

/**
 * Makes a node look at another, or at nothing. Looking at one, the node loses its rotation (and
 * its rotation keys), and a camera on it its focus, the node looked at being its focus point.
 * Looking at nothing, it keeps the turn it had (and loses its roll keys), and a camera on it is
 * focused where it looked.
 *
 * @param scene - The document and its ids.
 * @param node - The node.
 * @param target - The node it looks at (one {@link lookAtCandidates} gives), or null for none.
 * @returns The scene, and what else changed, to say.
 */
const setLookAt = (scene: Scene, node: number, target: number | null): { scene: Scene; message?: string } => {
    const { doc } = scene;
    const own = doc.nodes[node];
    if (!own || (own.lookAt?.node ?? null) === target) return { scene };
    const nodes = doc.nodes.slice();
    const cameras = doc.elements?.camera?.slice();
    const camera = cameras?.findIndex((c) => c.node === node) ?? -1;
    if (target === null) {
        const { lookAt: _lookAt, ...rest } = own;
        const rotation = restTransform(doc, node)?.rotation ?? [0, 0, 0];
        nodes[node] = { ...rest, transform: { ...own.transform, rotation } };
        if (camera >= 0) {
            const pose = cameraPose(doc, camera)!;
            const distance = Math.hypot(...pose.lookAt.map((v, i) => v - pose.position[i]));
            cameras![camera] = { ...cameras![camera], focus: Math.round((distance / (own.transform?.scale ?? 1)) * 1e5) / 1e5 || 1 };
        }
    } else {
        const { rotation: _rotation, ...transform } = own.transform ?? {};
        nodes[node] = { ...own, transform, lookAt: { ...own.lookAt, node: target } };
        if (camera >= 0) {
            const { focus: _focus, ...rest } = cameras![camera];
            cameras![camera] = rest;
        }
    }
    const next: Scene = {
        doc: { ...doc, nodes, ...(cameras && { elements: { ...doc.elements, camera: cameras } }) },
        ids: scene.ids
    };
    const name = target === null ? 'roll' : 'rotation';
    const { scene: stripped, stripped: count } = stripNodeValues(next, node, [name]);
    return {
        scene: stripped,
        message: count
            ? `Removed ${nodeName(doc, node)}'s ${name} keys: ${target === null ? 'only a node looking at another rolls' : 'the node it looks at turns it'}`
            : undefined
    };
};

/**
 * Gives a node a node to look at: a new sibling where it looks (a camera's focus point, else a unit
 * ahead), named for it.
 *
 * @param scene - The document and its ids.
 * @param node - The node.
 * @returns The scene, the new node's index, and what else changed, to say.
 */
const addLookAtTarget = (scene: Scene, node: number): { scene: Scene; target: number; message?: string } => {
    const { doc, ids } = scene;
    const camera = doc.elements?.camera?.findIndex((c) => c.node === node) ?? -1;
    const parent = parents(doc)[node] ?? -1;
    const point =
        camera >= 0
            ? cameraPose(doc, camera)!.lookAt
            : (() => {
                  const m = worldMatrix(doc, node, parents(doc));
                  const local = parent >= 0 ? worldMatrix(doc, parent, parents(doc)).invert() : new Mat4();
                  return [...local.mul(m).transformPoint(new Vec3(0, 0, -1)).toArray()] as number[];
              })();
    const target = doc.nodes.length;
    // named for it, numbered past the names taken
    const names = new Set(doc.nodes.map((n) => n.name));
    const base = `${nodeName(doc, node)} target`;
    let name = base;
    for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
    const nodes = withChild(
        [...doc.nodes, { name, transform: { position: point.map((v) => Math.round(v * 1e5) / 1e5) as [number, number, number] } }],
        parent,
        target
    );
    const added: Scene = { doc: { ...doc, nodes }, ids: { ...ids, nodes: [...ids.nodes, newId()] } };
    return { ...setLookAt(added, node, target), target };
};

export type { AnimationIds, IdTable, Placement, Scene, Selection };
export {
    COMPONENT_TYPES,
    ELEMENT_TYPES,
    addLookAt,
    addLookAtTarget,
    lookAtCandidates,
    setLookAt,
    dropMap,
    newId,
    rewrite,
    addCamera,
    addAnnotation,
    addCameraNode,
    cameraPoseIn,
    ownCamera,
    sortAnnotations,
    addEffect,
    addNode,
    addShape,
    addSound,
    addSplat,
    addVolume,
    addBoxVolume,
    setCollision,
    setSkybox,
    deleteElement,
    deleteNode,
    indexOf,
    makeAnimationIds,
    makeIds,
    moveElement,
    moveNode,
    parents,
    shapeOn,
    subtree,
    volumeLabel,
    syncAnimationIds
};
