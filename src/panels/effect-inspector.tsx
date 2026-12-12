import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { EFFECT_TYPES } from '../scene/effect';
import type { EffectType } from '../scene/effect';
import { ActionRow, Button, PanelSection, SelectRow, TextRow, ToggleRow } from '../ui-kit';

import { ValueSliderRow } from './value-events';

type Edit = (path: Path, value: unknown) => void;

type EffectInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The effect's index in `elements.effect`. */
    index: number;
    edit: Edit;
    /** Selects the volume it acts in. */
    onSelectVolume: (volume: number) => void;
    onDelete: () => void;
};

/**
 * One effect: its name, type and volume; its strength, which events can change (Change when…),
 * and whether it acts outside the volume instead; and the splats it acts on, all of them unless
 * limited. Its place is its volume's, moved in the viewport.
 */
const EffectInspector = ({ doc, index, edit, onSelectVolume, onDelete }: EffectInspectorProps) => {
    const effect = doc.elements?.effect?.[index];
    if (!effect) return null;
    const ep = (...keys: (string | number)[]) => ['elements', 'effect', index, ...keys];
    const placeholder = `Effect ${index}`;
    const type = EFFECT_TYPES.find((t) => t.value === effect.type);
    const volumes = (doc.elements?.volume ?? []).map((volume, i) => ({
        value: String(i),
        label: volume.name ?? `Volume ${i}`
    }));
    const splats = doc.elements?.splat ?? [];
    const limited = effect.splats !== undefined;

    return (
        <>
            <PanelSection title={effect.name ?? placeholder} icon={type?.icon ?? 'effect'}>
                <TextRow
                    label="Name"
                    value={effect.name ?? ''}
                    placeholder={placeholder}
                    onChange={(v) => edit(ep('name'), v || undefined)}
                />
                <SelectRow
                    label="Type"
                    title={type?.title}
                    value={effect.type}
                    options={EFFECT_TYPES}
                    onChange={(v: EffectType) => edit(ep('type'), v)}
                />
                <SelectRow
                    label="Volume"
                    title="The volume it acts in; its falloff fades the effect beyond the shape"
                    value={String(effect.volume)}
                    options={volumes}
                    onChange={(v) => edit(ep('volume'), Number(v))}
                />
                <ActionRow>
                    <Button icon="node-box" onClick={() => onSelectVolume(effect.volume)}>
                        Select volume
                    </Button>
                    <Button icon="delete" variant="destructive" onClick={onDelete}>
                        Delete
                    </Button>
                </ActionRow>
            </PanelSection>

            <PanelSection title="Effect" icon="effect">
                <ValueSliderRow
                    label="Strength"
                    title="How much it acts, 0 not at all to 1 fully. Events can change it over a time."
                    value={effect.strength ?? 1}
                    min={0}
                    max={1}
                    step={0.01}
                    target={{ effect: index }}
                    name="strength"
                    onChange={(v) => edit(ep('strength'), v === 1 ? undefined : v)}
                />
                <ToggleRow
                    label="Invert"
                    title="Act on the gaussians outside the volume instead"
                    value={effect.invert ?? false}
                    onChange={(v) => edit(ep('invert'), v || undefined)}
                />
            </PanelSection>

            <PanelSection title="Splats" icon="node-splat">
                <ToggleRow
                    label="All splats"
                    title="Act on every splat in the volume; off, only on those ticked below"
                    value={!limited}
                    // limiting starts from every splat, so nothing changes until one is unticked
                    onChange={(all) => edit(ep('splats'), all ? undefined : splats.map((_, i) => i))}
                />
                {limited &&
                    splats.map((splat, i) => (
                        <ToggleRow
                            key={i}
                            label={splat.name ?? `Splat ${i}`}
                            value={effect.splats!.includes(i)}
                            onChange={(on) =>
                                edit(
                                    ep('splats'),
                                    on
                                        ? [...effect.splats!, i].sort((a, b) => a - b)
                                        : effect.splats!.filter((s) => s !== i)
                                )
                            }
                        />
                    ))}
            </PanelSection>
        </>
    );
};

export { EffectInspector };
