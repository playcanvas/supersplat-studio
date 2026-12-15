import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import type { Path } from '../scene/edit';
import { EFFECT_TYPES } from '../scene/effect';
import type { EffectType } from '../scene/effect';
import { describeAction } from '../scene/events';
import type { ActionTarget } from '../scene/events';
import { elementLabel } from '../scene/names';
import { ActionRow, MenuButton, NumericInput, PanelSection, PropertyRow, TextRow } from '../ui-kit';

import { PlaceButton } from './place-button';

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
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

const EVENT_LABELS: Record<string, string> = {
    enter: 'Camera enters',
    exit: 'Camera leaves',
    click: 'Clicked'
};

/**
 * One volume: its name, how far its effects fade beyond its shapes, and Place; the effects acting
 * in it with Add effect; and what its events do, if anything, each line selecting what it names.
 * Its shapes are its node's children in the tree. Its position and rotation are its node's, moved
 * in the viewport.
 */
const VolumeInspector = ({
    doc,
    index,
    edit,
    placing,
    onPlace,
    onSelect,
    onAddEffect,
    actions
}: VolumeInspectorProps) => {
    const volume = doc.elements?.volume?.[index];
    if (!volume) return null;
    const vp = (...keys: (string | number)[]) => ['elements', 'volume', index, ...keys];
    const placeholder = elementLabel(doc, 'volume', index, false);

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
            {/* headed by what it is; its node's header names it */}
            <PanelSection title="Volume" icon="volume" actions={actions}>
                <TextRow
                    label="Name"
                    value={volume.name ?? ''}
                    placeholder={placeholder}
                    onChange={(v) => edit(vp('name'), v || undefined)}
                />
                <PropertyRow
                    label="Falloff"
                    title="How far inside its shapes its effects fade in from nothing at the surface, in its node's units: nothing acts beyond them. Events ignore it."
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
                <PlaceButton placing={placing} onPlace={onPlace} />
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

            {used.length > 0 && (
                <PanelSection title="Used by" icon="trigger">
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
                </PanelSection>
            )}
        </>
    );
};

export type { UsedTarget };
export { VolumeInspector };
