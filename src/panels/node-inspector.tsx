import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import type { Keying } from '../app/use-keying';
import type { NodeTransform } from '../scene/animation';
import type { Path } from '../scene/edit';
import {
    ActionRow,
    Button,
    KeyButton,
    NumericInput,
    PanelSection,
    PropertyRow,
    TextRow,
    useTimeValue,
    VectorRow
} from '../ui-kit';

import { keyMenu } from './value-events';

type Edit = (path: Path, value: unknown) => void;

type NodeInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The node's index in `nodes`. */
    index: number;
    edit: Edit;
    /** Keying while the timeline previews an animation: its transform is the animation's then. */
    keying: Keying;
    onAddChild: () => void;
    onAddCamera: () => void;
    onDelete: () => void;
    canAddCamera: boolean;
    /** What the node carries, each component's sections, between its transform and Add. */
    children?: ReactNode;
};

const LABELS: Record<keyof NodeTransform, string> = { position: 'position', rotation: 'rotation', scale: 'scale' };

/**
 * One node: its name and local transform, what it carries, and what can be added under it. Its
 * parent is set in the tree. While the timeline previews an animation, each transform value has a key diamond, and a
 * transform the animation moves shows (and edits) the animation's at the playhead: keyed with
 * auto-key on, otherwise changed until it's keyed or reverted.
 */
const NodeInspector = ({
    doc,
    index,
    edit,
    keying,
    onAddChild,
    onAddCamera,
    onDelete,
    canAddCamera,
    children
}: NodeInspectorProps) => {
    const now = useTimeValue(keying.time);
    const node = doc.nodes[index];
    if (!node) return null;

    const np = (...keys: (string | number)[]) => ['nodes', index, ...keys];
    const own = node.transform ?? {};
    const shown = keying.shownTransform(index, now);
    const transform: NodeTransform = shown ?? {
        position: own.position ?? [0, 0, 0],
        rotation: own.rotation ?? [0, 0, 0],
        scale: own.scale ?? 1
    };
    const { position, rotation, scale } = transform;
    const changed = keying.pending?.kind === 'node' && keying.pending.index === index;
    // a transform value's edit: the animation's while it moves the node, otherwise the node's own
    const setValue = <K extends keyof NodeTransform>(name: K, value: NodeTransform[K]) => {
        if (shown) keying.editTransform(index, { ...transform, [name]: value });
        else edit(np('transform', name), value);
    };
    const diamond = (name: keyof NodeTransform) => {
        if (!keying.animation) return undefined;
        const state = keying.keyState({ kind: 'node', index }, name, now);
        return (
            <KeyButton
                state={state}
                label={`Key ${LABELS[name]}`}
                title={state === 'keyed' ? 'Keyed here: click to remove the key' : 'Key the transform here'}
                onClick={() =>
                    state === 'keyed' ? keying.unkeyAt({ kind: 'node', index }) : keying.keyNode(index, transform)
                }
            />
        );
    };

    // a transform value's right-click menu: key it, or remove its key, as its diamond does
    const keyItems = (name: keyof NodeTransform) =>
        keying.animation
            ? keyMenu(
                  keying.keyState({ kind: 'node', index }, name, now) === 'keyed',
                  () => keying.keyNode(index, transform),
                  () => keying.unkeyAt({ kind: 'node', index })
              )
            : undefined;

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
                <VectorRow
                    label="Position"
                    value={position}
                    adornment={diamond('position')}
                    menu={keyItems('position')}
                    onChange={(v) => setValue('position', v)}
                />
                <VectorRow
                    label="Rotation (°)"
                    value={rotation}
                    step={1}
                    adornment={diamond('rotation')}
                    menu={keyItems('rotation')}
                    onChange={(v) => setValue('rotation', v)}
                />
                <PropertyRow label="Scale" adornment={diamond('scale')} menu={keyItems('scale')}>
                    <NumericInput
                        label="Scale"
                        value={scale}
                        min={0.001}
                        onChange={(v) => {
                            if (v > 0) setValue('scale', v);
                        }}
                    />
                </PropertyRow>
                {changed && (
                    <ActionRow>
                        <Button icon="key-add" onClick={() => keying.keyNode(index, transform)}>
                            Key
                        </Button>
                        <Button icon="reset" onClick={keying.revert}>
                            Revert
                        </Button>
                    </ActionRow>
                )}
            </PanelSection>

            {children}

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
