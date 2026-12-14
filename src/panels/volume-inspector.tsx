import { MAX_VOLUME_SHAPES } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import type { Path } from '../scene/edit';
import { EFFECT_TYPES } from '../scene/effect';
import type { EffectType } from '../scene/effect';
import { describeAction } from '../scene/events';
import type { ActionTarget } from '../scene/events';
import { VOLUME_SHAPES } from '../scene/volume';
import type { ShapeType } from '../scene/volume';
import { ActionRow, Button, MenuButton, NumericInput, PanelSection, PropertyRow, TextRow } from '../ui-kit';

type Edit = (path: Path, value: unknown) => void;

/** Something a volume's "Used by" line names, for the inspector to select. */
type UsedTarget = ActionTarget;

type VolumeInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The volume's index in `elements.volume`. */
    index: number;
    edit: Edit;
    /** Whether Place is armed on this volume. */
    placing: boolean;
    /** Arms Place, or disarms it; absent until the scene has loaded. */
    onPlace?: () => void;
    /** Selects what a "Used by" line or an effect's line names. */
    onSelect: (target: UsedTarget) => void;
    /** Adds an effect of a type acting in it, and selects it. */
    onAddEffect: (type: EffectType) => void;
    /** Adds a shape of a kind, on a new child of its node, and selects that node. */
    onAddShape: (shape: ShapeType) => void;
    /** Selects a shape's node. */
    onSelectNode: (node: number) => void;
    onDelete: () => void;
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

const EVENT_LABELS: Record<string, string> = {
    enter: 'Camera enters',
    exit: 'Camera leaves',
    click: 'Clicked'
};

/**
 * One volume: its name; its shapes, each line selecting the node that places it (where the shape
 * is edited), with Add shape; how far its effects fade beyond them; Place; the
 * effects acting in it with Add effect; and what its events do, each line selecting what it names.
 * Its position and rotation are its node's, moved in the viewport.
 */
const VolumeInspector = ({
    doc,
    index,
    edit,
    placing,
    onPlace,
    onSelect,
    onAddEffect,
    onAddShape,
    onSelectNode,
    onDelete,
    actions
}: VolumeInspectorProps) => {
    const volume = doc.elements?.volume?.[index];
    if (!volume) return null;
    const vp = (...keys: (string | number)[]) => ['elements', 'volume', index, ...keys];
    const placeholder = `Volume ${index}`;
    const kind = (shape: ShapeType) => VOLUME_SHAPES.find((s) => s.value === shape);

    // what its events do
    const used = Object.entries(volume.on ?? {}).flatMap(([event, actions]) =>
        (actions ?? []).map((action) => {
            const { text, target } = describeAction(doc, action);
            return { text: `${EVENT_LABELS[event] ?? event}: ${text}`, target };
        })
    );
    // the effects acting in it
    const effects = (doc.elements?.effect ?? []).flatMap((effect, i) =>
        effect.volume === index ? [{ effect, index: i }] : []
    );

    return (
        <>
            <PanelSection
                title={volume.name ?? placeholder}
                icon={volume.shapes.length === 1 ? kind(volume.shapes[0].shape)?.icon : 'node-box'}
                actions={actions}
            >
                <TextRow
                    label="Name"
                    value={volume.name ?? ''}
                    placeholder={placeholder}
                    onChange={(v) => edit(vp('name'), v || undefined)}
                />
                {/* its effects go with it */}
                <ActionRow>
                    <Button icon="delete" variant="destructive" onClick={onDelete}>
                        Delete
                    </Button>
                </ActionRow>
            </PanelSection>

            <PanelSection title="Shapes" icon="node-box">
                <ul className="used-by volume-shapes">
                    {volume.shapes.map((shape, i) => (
                        <li key={i}>
                            <button type="button" className="used-by-link" onClick={() => onSelectNode(shape.node)}>
                                {doc.nodes[shape.node]?.name ?? kind(shape.shape)?.label ?? shape.shape}
                            </button>
                        </li>
                    ))}
                </ul>
                <PropertyRow
                    label="Falloff"
                    title="How far beyond its shapes its effects fade to nothing, in its node's units. Events ignore it."
                >
                    <NumericInput
                        label="Falloff"
                        value={volume.falloff ?? 0}
                        min={0}
                        onChange={(v) => {
                            if (v >= 0) edit(vp('falloff'), v || undefined);
                        }}
                    />
                </PropertyRow>
                <ActionRow>
                    <MenuButton
                        label="Add shape"
                        icon="plus"
                        title={
                            volume.shapes.length < MAX_VOLUME_SHAPES
                                ? 'Another shape, on a node of its own under the volume’s; the volume is all its shapes together'
                                : `A volume has at most ${MAX_VOLUME_SHAPES} shapes`
                        }
                        disabled={volume.shapes.length >= MAX_VOLUME_SHAPES}
                        items={VOLUME_SHAPES.map((shape) => ({
                            text: shape.label,
                            icon: shape.icon,
                            onSelect: () => onAddShape(shape.value)
                        }))}
                    />
                    <Button
                        icon="place"
                        variant={placing ? 'primary' : undefined}
                        disabled={!onPlace}
                        title={
                            placing
                                ? 'Click in the view to put it there; drag out to size it. Escape leaves it as it is.'
                                : 'Put it where you click in the view, sized by dragging out'
                        }
                        onClick={onPlace}
                    >
                        {placing ? 'Placing…' : 'Place'}
                    </Button>
                </ActionRow>
            </PanelSection>

            <PanelSection title="Effects" icon="effect">
                {effects.length ? (
                    <ul className="used-by volume-effects">
                        {effects.map(({ effect, index: i }) => (
                            <li key={i}>
                                <button
                                    type="button"
                                    className="used-by-link"
                                    onClick={() => onSelect({ kind: 'effect', index: i })}
                                >
                                    {effect.name ?? `Effect ${i}`}
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="used-by">No effects act in it yet.</p>
                )}
                <ActionRow>
                    <MenuButton
                        label="Add effect"
                        icon="plus"
                        title="An effect on the gaussians in this volume"
                        items={EFFECT_TYPES.map((type) => ({
                            text: type.label,
                            icon: type.icon,
                            title: type.title,
                            onSelect: () => onAddEffect(type.value)
                        }))}
                    />
                </ActionRow>
            </PanelSection>

            <PanelSection title="Used by" icon="trigger">
                {used.length ? (
                    <ul className="used-by">
                        {used.map(({ text, target }, i) => (
                            <li key={i}>
                                {target ? (
                                    <button type="button" className="used-by-link" onClick={() => onSelect(target)}>
                                        {text}
                                    </button>
                                ) : (
                                    text
                                )}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="used-by">Nothing uses it yet.</p>
                )}
            </PanelSection>
        </>
    );
};

export type { UsedTarget };
export { VolumeInspector };
