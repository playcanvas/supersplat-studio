import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { EFFECT_TYPES } from '../scene/effect';
import type { EffectType } from '../scene/effect';
import { describeAction } from '../scene/events';
import type { ActionTarget } from '../scene/events';
import { changeShape, VOLUME_SHAPES } from '../scene/volume';
import type { VolumeShape } from '../scene/volume';
import {
    ActionRow,
    Button,
    MenuButton,
    NumericInput,
    PanelSection,
    PropertyRow,
    SelectRow,
    SliderRow,
    TextRow
} from '../ui-kit';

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
    onDelete: () => void;
};

const EVENT_LABELS: Record<string, string> = {
    enter: 'Camera enters',
    exit: 'Camera leaves',
    click: 'Clicked'
};

/**
 * One volume: its name, shape and size, how far its effects fade beyond it, Place, the effects
 * acting in it with Add effect, and what its events do, each line selecting what it names.
 * Changing the shape converts the size, as the SuperSplat editor does. Its position and rotation
 * are its node's, moved in the viewport.
 */
const VolumeInspector = ({
    doc,
    index,
    edit,
    placing,
    onPlace,
    onSelect,
    onAddEffect,
    onDelete
}: VolumeInspectorProps) => {
    const volume = doc.elements?.volume?.[index];
    if (!volume) return null;
    const vp = (...keys: (string | number)[]) => ['elements', 'volume', index, ...keys];
    const placeholder = `Volume ${index}`;
    const size = (key: string, label: string, value: number, onChange: (v: number) => void) => (
        <PropertyRow key={key} label={label}>
            <NumericInput
                label={label}
                value={value}
                min={0.001}
                onChange={(v) => {
                    if (v > 0) onChange(v);
                }}
            />
        </PropertyRow>
    );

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
                icon={VOLUME_SHAPES.find((s) => s.value === volume.shape)?.icon}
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

            <PanelSection title="Shape" icon="node-box">
                <SelectRow
                    label="Shape"
                    value={volume.shape}
                    options={VOLUME_SHAPES}
                    onChange={(shape: VolumeShape) => edit(vp(), changeShape(volume, shape))}
                />
                {volume.shape === 'box' &&
                    (['X', 'Y', 'Z'] as const).map((axis, i) =>
                        size(axis, `Size ${axis}`, volume.halfExtents[i] * 2, (v) => {
                            const halfExtents: [number, number, number] = [...volume.halfExtents];
                            halfExtents[i] = v / 2;
                            edit(vp('halfExtents'), halfExtents);
                        })
                    )}
                {volume.shape !== 'box' && size('radius', 'Radius', volume.radius, (v) => edit(vp('radius'), v))}
                {volume.shape !== 'box' &&
                    volume.shape !== 'sphere' &&
                    size('height', 'Height', volume.height, (v) => edit(vp('height'), v))}
                <SliderRow
                    label="Falloff"
                    title="How far beyond the shape its effects fade to nothing, as a share of its size. Events ignore it."
                    value={volume.falloff ?? 0}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={(v) => edit(vp('falloff'), v || undefined)}
                />
                <ActionRow>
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
