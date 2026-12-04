import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { useState } from 'react';

import type { Path } from '../scene/edit';
import { NumberField, Row, Section, Vec3Field } from '../ui/fields';

type Edit = (path: Path, value: unknown) => void;

// What the node places, for the list
const describe = (doc: ExperienceSettingsV3, index: number) => {
    const counts = Object.entries(doc.elements ?? {}).flatMap(([type, list]) => {
        const n = (list as { node?: number }[]).filter((e) => e.node === index).length;
        return n ? [`${n} ${type}`] : [];
    });
    return counts.join(', ');
};

const NodesPanel = ({ doc, edit }: { doc: ExperienceSettingsV3; edit: Edit }) => {
    const { nodes } = doc;
    const [selected, setSelected] = useState(0);
    const index = Math.min(selected, nodes.length - 1);
    const node = nodes[index];

    if (!node) {
        return <p className="empty">This scene has no nodes.</p>;
    }

    const np = (...keys: (string | number)[]) => ['nodes', index, ...keys];
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = node.transform ?? {};

    // depth in the hierarchy, for indenting the list
    const parent = new Array<number>(nodes.length).fill(-1);
    nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parent[c] = i)));
    const depth = (i: number): number => (parent[i] === -1 ? 0 : 1 + depth(parent[i]));

    return (
        <>
            <Section title="Nodes">
                <div className="list">
                    {nodes.map((n, i) => (
                        <button
                            key={i}
                            type="button"
                            className={i === index ? 'list-item selected' : 'list-item'}
                            style={{ paddingLeft: 8 + depth(i) * 14 }}
                            onClick={() => setSelected(i)}
                        >
                            {n.name ?? `Node ${i}`}
                            <span className="muted">{describe(doc, i)}</span>
                        </button>
                    ))}
                </div>
            </Section>

            <Section title={node.name ?? `Node ${index}`}>
                <Row label="Name">
                    <input
                        className="text"
                        value={node.name ?? ''}
                        placeholder={`Node ${index}`}
                        onChange={(e) => edit(np('name'), e.target.value || undefined)}
                    />
                </Row>
                <Vec3Field label="Position" value={position} onChange={(v) => edit(np('transform', 'position'), v)} />
                <Vec3Field
                    label="Rotation (°)"
                    value={rotation}
                    step={1}
                    onChange={(v) => edit(np('transform', 'rotation'), v)}
                />
                <Row label="Scale">
                    <NumberField
                        label="Scale"
                        value={scale}
                        min={0.001}
                        onChange={(v) => {
                            if (v > 0) edit(np('transform', 'scale'), v);
                        }}
                    />
                </Row>
            </Section>
        </>
    );
};

export { NodesPanel };
