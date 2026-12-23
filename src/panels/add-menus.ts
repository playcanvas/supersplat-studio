import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { MAX_VOLUME_SHAPES } from '@playcanvas/supersplat-viewer/settings';

import type { Placement } from '../scene/ops';
import { lookAtCandidates, shapeOn } from '../scene/ops';
import { VOLUME_SHAPES } from '../scene/volume';
import type { ShapeType } from '../scene/volume';
import type { MenuItem } from '../ui-kit';

/**
 * What the add menus do. One that is absent can't be done yet: a camera or a volume until the
 * scene has loaded, a splat outside a project opened from a folder.
 */
type Adders = {
    /** An empty node under a parent (-1 for the top level). */
    node: (parent: number) => void;
    /** A camera at the current view, on a new node under a parent. */
    camera?: (parent: number) => void;
    /** A volume on a new node under a parent, its first shape of a kind, then placed. */
    volume?: (parent: number, shape: ShapeType) => void;
    /** A shape added to a volume. */
    shape: (volume: number, shape: ShapeType) => void;
    /** Splats from files, on new nodes under a parent or on a node. */
    splat?: (place: Placement) => void;
    /** A camera at the current view, on a node. */
    cameraOn?: (node: number) => void;
    /** A volume on a node, its first shape of a kind. */
    volumeOn?: (node: number, shape: ShapeType) => void;
    /** An annotation placed by a click on a splat, on a new node of its own under a parent. */
    annotation?: (parent: number) => void;
    /** Sounds from files, each on a new node under a parent where the view looks. */
    sound?: (parent: number) => void;
    /** Sounds from files, on a node. */
    soundOn?: (node: number) => void;
    /** Meshes from .glb files, each on a new node under a parent where the view looks. */
    mesh?: (parent: number) => void;
    /** Meshes from .glb files, on a node. */
    meshOn?: (node: number) => void;
    /** A collision generated from the splats, on a new node under a parent or on a node. */
    collision?: (place: Placement) => void;
    /** A collision from a file, on a new node under a parent or on a node. */
    collisionFile?: (place: Placement) => void;
    /** A node to look at, made beside a node where it looks, which the node then looks at. */
    lookAtOn?: (node: number) => void;
};

// what the Sound rows say: what they add, or why they can't
const soundTitle = (can: boolean) =>
    can
        ? 'Audio files copied into the project, each a sound heard around its node'
        : 'A project opened from a folder can add sounds';

// what the Mesh rows say: what they add, or why they can't
const meshTitle = (can: boolean) =>
    can
        ? '.glb files copied into the project, each a mesh drawn at its node'
        : 'A project opened from a folder can add meshes';

// the Collision rows, generated (among what Studio makes) and from a file (among the files): what
// each adds, or why it can't
const collisionRows = (doc: ExperienceSettingsV3, adders: Adders, place: Placement): MenuItem[] => {
    const has = !!doc.elements?.collision?.length;
    const row = (text: string, add: Adders['collision'], what: string, cant: string): MenuItem => ({
        text,
        icon: 'collision',
        title: has
            ? 'A scene has one collision: switch it between generated and a file in its inspector'
            : add
              ? what
              : cant,
        disabled: has || !add,
        onSelect: () => add?.(place)
    });
    return [
        row(
            'Collision',
            adders.collision,
            'Walk mode keeps to it: voxels Build generates from the splats, inside a volume fitted to them',
            'A project opened from a folder can generate collision, once the scene has loaded'
        ),
        row(
            'Collision from file…',
            adders.collisionFile,
            'Walk mode keeps to it: a .glb, or a .voxel.json with its .voxel.bin, copied into the project',
            'A project opened from a folder can add collision'
        )
    ];
};

// what the Annotation rows say: what a click does, or why it can't
const annotationTitle = (adders: Adders) =>
    adders.annotation
        ? 'A point of interest: click a splat in the view to put it there'
        : 'Annotations can be added once the scene has loaded, up to 50';

// a row for each kind of shape
const shapeRows = (onSelect: (shape: ShapeType) => void): MenuItem[] =>
    VOLUME_SHAPES.map((s) => ({ text: s.label, icon: s.icon, onSelect: () => onSelect(s.value) }));

/**
 * The menu of new nodes: a node, a camera, a shape for the volume in hand or else a volume, an
 * annotation and a generated collision; then splats, meshes, sounds and a collision from files. Each goes
 * under `parent`.
 *
 * @param doc - The document.
 * @param adders - What adding does.
 * @param parent - Where new nodes go: a node, or -1 for the top level.
 * @param volume - The volume a new shape joins (the one selected or around the selection), or null.
 * @returns The rows.
 */
const newItems = (
    doc: ExperienceSettingsV3,
    adders: Adders,
    parent: number,
    volume: number | null
): (MenuItem | null)[] => {
    const { camera, volume: addVolume, shape, splat } = adders;
    const [generated, fromFile] = collisionRows(doc, adders, { parent });
    const full = volume !== null && (doc.elements?.volume?.[volume]?.shapes.length ?? 0) >= MAX_VOLUME_SHAPES;
    return [
        {
            text: 'Node',
            icon: 'group',
            title: 'An empty node, to group and move what goes under it',
            onSelect: () => adders.node(parent)
        },
        {
            text: 'Camera',
            icon: 'camera-panel',
            title: camera
                ? 'A camera at the current view, on a node of its own'
                : 'Cameras can be added once the scene has loaded',
            disabled: !camera,
            onSelect: () => camera?.(parent)
        },
        // a volume in hand takes a shape; anywhere else a new volume starts
        volume === null
            ? {
                  text: 'Volume',
                  icon: 'volume',
                  disabled: !addVolume,
                  items: shapeRows((kind) => addVolume?.(parent, kind))
              }
            : {
                  text: 'Shape',
                  icon: 'node-box',
                  title: full ? 'It has the most shapes a volume has' : undefined,
                  disabled: full,
                  items: shapeRows((kind) => shape(volume, kind))
              },
        {
            text: 'Annotation',
            icon: 'annotation',
            title: annotationTitle(adders),
            disabled: !adders.annotation,
            onSelect: () => adders.annotation?.(parent)
        },
        generated,
        null,
        {
            text: 'Splat from file…',
            icon: 'import',
            title: splat
                ? 'A PLY as a source, other formats copied into the project, each on a node of its own'
                : 'A project opened from a folder can add splats',
            disabled: !splat,
            onSelect: () => splat?.({ parent })
        },
        {
            text: 'Mesh from file…',
            icon: 'mesh',
            title: meshTitle(!!adders.mesh),
            disabled: !adders.mesh,
            onSelect: () => adders.mesh?.(parent)
        },
        {
            text: 'Sound from file…',
            icon: 'sound',
            title: soundTitle(!!adders.sound),
            disabled: !adders.sound,
            onSelect: () => adders.sound?.(parent)
        },
        fromFile
    ];
};

/**
 * The menu of components to add to a node: a camera at the node's transform (unless it has one), a
 * volume (unless it has one, or places a volume's shape), a generated collision, then splats, meshes,
 * sounds and a collision from files.
 *
 * @param doc - The document.
 * @param adders - What adding does.
 * @param node - The node.
 * @returns The rows.
 */
const componentItems = (doc: ExperienceSettingsV3, adders: Adders, node: number): (MenuItem | null)[] => {
    const { cameraOn, volumeOn, splat } = adders;
    const hasCamera = !!doc.elements?.camera?.some((c) => c.node === node);
    const hasVolume = !!doc.elements?.volume?.some((v) => v.node === node) || !!shapeOn(doc, node);
    const [generated, fromFile] = collisionRows(doc, adders, { node });
    return [
        {
            text: 'Camera',
            icon: 'camera-panel',
            disabled: !cameraOn || hasCamera,
            onSelect: () => cameraOn?.(node)
        },
        {
            text: 'Look at',
            icon: 'crosshair',
            title: 'Keeps it facing another node, the first in the scene until its Target picks one; a camera aims at it',
            disabled: !adders.lookAtOn || !!doc.nodes[node]?.lookAt || !lookAtCandidates(doc, node).length,
            onSelect: () => adders.lookAtOn?.(node)
        },
        {
            text: 'Volume',
            icon: 'volume',
            disabled: !volumeOn || hasVolume,
            items: shapeRows((kind) => volumeOn?.(node, kind))
        },
        generated,
        {
            text: 'Splat from file…',
            icon: 'import',
            disabled: !splat,
            onSelect: () => splat?.({ node })
        },
        {
            text: 'Mesh from file…',
            icon: 'mesh',
            title: meshTitle(!!adders.meshOn),
            disabled: !adders.meshOn,
            onSelect: () => adders.meshOn?.(node)
        },
        {
            text: 'Sound from file…',
            icon: 'sound',
            title: soundTitle(!!adders.soundOn),
            disabled: !adders.soundOn,
            onSelect: () => adders.soundOn?.(node)
        },
        fromFile
    ];
};

export type { Adders };
export { componentItems, newItems };
