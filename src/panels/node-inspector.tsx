import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { ActionRow, Button, NumericInput, PanelSection, PropertyRow, TextRow, VectorRow } from '../ui-kit';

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
            <PanelSection title={node.name ?? `Node ${index}`} icon="group">
                <TextRow
                    label="Name"
                    value={node.name ?? ''}
                    placeholder={`Node ${index}`}
                    onChange={(v) => edit(np('name'), v || undefined)}
                />
            </PanelSection>

            <PanelSection title="Transform" icon="transform">
                <VectorRow label="Position" value={position} onChange={(v) => edit(np('transform', 'position'), v)} />
                <VectorRow
                    label="Rotation (°)"
                    value={rotation}
                    step={1}
                    onChange={(v) => edit(np('transform', 'rotation'), v)}
                />
                <PropertyRow label="Scale">
                    <NumericInput
                        label="Scale"
                        value={scale}
                        min={0.001}
                        onChange={(v) => {
                            if (v > 0) edit(np('transform', 'scale'), v);
                        }}
                    />
                </PropertyRow>
            </PanelSection>

            <PanelSection title="Add" icon="plus">
                <ActionRow>
                    <Button icon="group" onClick={onAddChild}>
                        Child node
                    </Button>
                    <Button
                        icon="camera-panel"
                        disabled={!canAddCamera}
                        title="A camera on this node, at the current view"
                        onClick={onAddCamera}
                    >
                        Camera from view
                    </Button>
                </ActionRow>
                <ActionRow>
                    <Button icon="delete" variant="destructive" onClick={onDelete}>
                        Delete node
                    </Button>
                </ActionRow>
            </PanelSection>
        </>
    );
};

export { NodeInspector };
