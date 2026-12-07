import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import { ELEMENT_TYPES, parents } from '../scene/ops';
import type { IdTable, Selection } from '../scene/ops';

type OutlinerProps = {
    doc: ExperienceSettingsV3;
    ids: IdTable;
    selection: Selection;
    onSelect: (selection: Selection) => void;
    onAddNode: () => void;
    /** Adds a splat from a file, copied into the project's folder; absent when there is none. */
    onAddSplat?: () => void;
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

const same = (a: Selection, b: Selection) =>
    a.kind === b.kind &&
    (a.kind === 'scene' ||
        (a.kind === 'node' && b.kind === 'node' && a.id === b.id) ||
        (a.kind === 'element' && b.kind === 'element' && a.type === b.type && a.id === b.id));

/**
 * The scene as a tree: the scene's own settings, then each top-level node with the elements it
 * places and the nodes below it.
 */
const Outliner = ({ doc, ids, selection, onSelect, onAddNode, onAddSplat }: OutlinerProps) => {
    const parent = parents(doc);
    const elements = doc.elements as Record<string, { name?: string; node?: number }[]> | undefined;

    const row = (key: string, depth: number, target: Selection, label: string, kind: string, badge?: string) => (
        <button
            key={key}
            type="button"
            className={same(selection, target) ? 'tree-row selected' : 'tree-row'}
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => onSelect(target)}
        >
            <span className={`tree-kind tree-kind-${kind}`}>{kind === 'node' ? '▸' : '•'}</span>
            <span className="tree-label">{label}</span>
            {badge && <span className="badge">{badge}</span>}
        </button>
    );

    const nodeRows = (index: number, depth: number): ReactNode[] => {
        const node = doc.nodes[index];
        const rows: ReactNode[] = [
            row(
                `n${ids.nodes[index]}`,
                depth,
                { kind: 'node', id: ids.nodes[index] },
                node.name ?? `Node ${index}`,
                'node'
            )
        ];
        for (const type of ELEMENT_TYPES) {
            (elements?.[type] ?? []).forEach((element, i) => {
                if (element.node !== index) return;
                const id = ids.elements[type]?.[i];
                if (!id) return;
                const start = type === 'camera' && doc.start?.camera === i ? 'start' : undefined;
                rows.push(
                    row(
                        `${type}${id}`,
                        depth + 1,
                        { kind: 'element', type, id },
                        element.name ?? `${LABELS[type]} ${i}`,
                        type,
                        start
                    )
                );
            });
        }
        for (const child of node.children ?? []) rows.push(...nodeRows(child, depth + 1));
        return rows;
    };

    // elements with no node (a non-spatial sound) sit under the scene
    const unplaced = ELEMENT_TYPES.flatMap((type) =>
        (elements?.[type] ?? []).flatMap((element, i) => {
            const id = ids.elements[type]?.[i];
            return element.node === undefined && id
                ? [row(`${type}${id}`, 1, { kind: 'element', type, id }, element.name ?? `${LABELS[type]} ${i}`, type)]
                : [];
        })
    );

    return (
        <aside className="outliner">
            <div className="outliner-header">
                <span>Scene</span>
                <button
                    type="button"
                    disabled={!onAddSplat}
                    title={
                        onAddSplat
                            ? 'Add a splat from a file, copied into the project folder, on a node of its own'
                            : 'A project opened from a folder can add splats'
                    }
                    onClick={onAddSplat}
                >
                    + Splat
                </button>
                <button type="button" title="Add a top-level node" onClick={onAddNode}>
                    + Node
                </button>
            </div>
            <div className="tree">
                {row('scene', 0, { kind: 'scene' }, 'Look and background', 'scene')}
                {unplaced}
                {doc.nodes.flatMap((_, i) => (parent[i] === -1 ? nodeRows(i, 0) : []))}
            </div>
        </aside>
    );
};

export { Outliner };
