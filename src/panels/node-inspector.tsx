import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { Box, Move3d, Plus, Trash2, Video } from 'lucide-react';

import type { Path } from '../scene/edit';
import { Button } from '../ui/button';
import { NumberField, Row, Section, TextField, Vec3Field } from '../ui/fields';

type Edit = (path: Path, value: unknown) => void;

type NodeInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The node's index in `nodes`. */
    index: number;
    edit: Edit;
    onAddChild: () => void;
    onAddCamera: () => void;
    onDelete: () => void;
    canAddCamera: boolean;
};

/** One node: its name and local transform, and what can be added under it. Its parent is set in the tree. */
const NodeInspector = ({ doc, index, edit, onAddChild, onAddCamera, onDelete, canAddCamera }: NodeInspectorProps) => {
    const node = doc.nodes[index];
    if (!node) return null;

    const np = (...keys: (string | number)[]) => ['nodes', index, ...keys];
    const { position = [0, 0, 0], rotation = [0, 0, 0], scale = 1 } = node.transform ?? {};

    return (
        <>
            <Section title={node.name ?? `Node ${index}`} icon={<Box />}>
                <TextField
                    label="Name"
                    value={node.name ?? ''}
                    placeholder={`Node ${index}`}
                    onChange={(v) => edit(np('name'), v || undefined)}
                />
            </Section>

            <Section title="Transform" icon={<Move3d />}>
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

            <Section title="Add" icon={<Plus />}>
                <Row label="">
                    <Button size="sm" variant="outline" onClick={onAddChild}>
                        <Box />
                        Child node
                    </Button>
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={!canAddCamera}
                        title="A camera on this node, at the current view"
                        onClick={onAddCamera}
                    >
                        <Video />
                        Camera from view
                    </Button>
                </Row>
                <Row label="">
                    <Button size="sm" variant="outline" className="text-destructive" onClick={onDelete}>
                        <Trash2 />
                        Delete node
                    </Button>
                </Row>
            </Section>
        </>
    );
};

export { NodeInspector };
