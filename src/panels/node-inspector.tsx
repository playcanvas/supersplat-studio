import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { parents, subtree } from '../scene/ops';
import { NumberField, Row, Section, Select, Vec3Field } from '../ui/fields';

type Edit = (path: Path, value: unknown) => void;

type NodeInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The node's index in `nodes`. */
    index: number;
    edit: Edit;
    onParent: (parent: number) => void;
    onAddChild: () => void;
    onAddCamera: () => void;
    onDelete: () => void;
    canAddCamera: boolean;
};

/** One node: its name, parent and local transform, and what can be added under it. */
const NodeInspector = ({
    doc,
    index,
    edit,
    onParent,
    onAddChild,
    onAddCamera,
    onDelete,
    canAddCamera
}: NodeInspectorProps) => {
    const node = doc.nodes[index];
    if (!node) return null;

    const np = (...keys: (string | number)[]) => ['nodes', index, ...keys];
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = node.transform ?? {};

    // any node outside its own subtree can be its parent
    const below = new Set(subtree(doc, index));
    const parentOptions = [
        { value: '-1', label: '(top level)' },
        ...doc.nodes.flatMap((n, i) => (below.has(i) ? [] : [{ value: String(i), label: n.name ?? `Node ${i}` }]))
    ];

    return (
        <>
            <Section title={node.name ?? `Node ${index}`}>
                <Row label="Name">
                    <input
                        className="text"
                        value={node.name ?? ''}
                        placeholder={`Node ${index}`}
                        onChange={(e) => edit(np('name'), e.target.value || undefined)}
                    />
                </Row>
                <Select
                    label="Parent"
                    value={String(parents(doc)[index])}
                    options={parentOptions}
                    onChange={(v) => onParent(Number(v))}
                />
            </Section>

            <Section title="Transform">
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

            <Section title="Add">
                <Row label="">
                    <button type="button" onClick={onAddChild}>
                        Child node
                    </button>
                    <button
                        type="button"
                        disabled={!canAddCamera}
                        title="A camera on this node, at the current view"
                        onClick={onAddCamera}
                    >
                        Camera from view
                    </button>
                </Row>
                <Row label="">
                    <button type="button" onClick={onDelete}>
                        Delete node
                    </button>
                </Row>
            </Section>
        </>
    );
};

export { NodeInspector };
