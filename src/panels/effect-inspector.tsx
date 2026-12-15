import type { ExperienceSettingsV3, HideTransition } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import type { Path } from '../scene/edit';
import { EFFECT_TYPES } from '../scene/effect';
import type { EffectType } from '../scene/effect';
import { elementLabel, nodePlaceholder } from '../scene/names';
import { ColorRow, PanelSection, SelectRow, SliderRow, TextRow, ToggleRow } from '../ui-kit';

import { ValueToggleRow } from './value-events';

type Edit = (path: Path, value: unknown) => void;

// a wind's settings, with their defaults (as the viewer takes them) and the editor's ranges
const WIND_ROWS: {
    key: 'strength' | 'speed' | 'direction' | 'gust' | 'flutter' | 'flutterSpeed' | 'leafSize';
    label: string;
    title: string;
    value: number;
    min: number;
    max: number;
    step: number;
}[] = [
    {
        key: 'strength',
        label: 'Strength',
        title: 'How far the gaussians sway at the top of the volume, in its node’s units',
        value: 0.02,
        min: 0,
        max: 0.2,
        step: 0.001
    },
    { key: 'speed', label: 'Speed', title: 'Sways per second', value: 0.5, min: 0, max: 3, step: 0.01 },
    {
        key: 'direction',
        label: 'Direction (°)',
        title: 'The heading it blows toward, around the up axis',
        value: 0,
        min: 0,
        max: 360,
        step: 1
    },
    { key: 'gust', label: 'Gust', title: 'How much gusts vary it', value: 0.5, min: 0, max: 1, step: 0.01 },
    {
        key: 'flutter',
        label: 'Flutter (°)',
        title: 'How far each leaf rocks; 0 for no leaves',
        value: 12,
        min: 0,
        max: 45,
        step: 0.5
    },
    {
        key: 'flutterSpeed',
        label: 'Flutter speed',
        title: 'Leaf rocks per second',
        value: 1.5,
        min: 0,
        max: 5,
        step: 0.01
    },
    {
        key: 'leafSize',
        label: 'Leaf size',
        title: 'The size of a leaf, the gaussians that rock together, in the volume node’s units',
        value: 0.05,
        min: 0.001,
        max: 0.25,
        step: 0.001
    }
];

const HIDE_BY: { value: HideTransition['type']; label: string }[] = [
    { value: 'fade', label: 'Fade' },
    { value: 'dissolve', label: 'Dissolve' },
    { value: 'reveal', label: 'Reveal' },
    { value: 'scatter', label: 'Scatter' },
    { value: 'cut', label: 'Cut' }
];

// a cut's rim colour, as the viewer takes it by default
const RIM_COLOR: [number, number, number] = [1, 0.7, 0.3];

type EffectInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The effect's index in `elements.effect`. */
    index: number;
    edit: Edit;
    /** Buttons in its header, such as delete. */
    actions?: ReactNode;
};

/**
 * One effect: its name, type and volume; whether it acts, which events can change (Change when…),
 * how long it takes to come on or go off, whether it acts outside the volume instead, and how it
 * hides across the volume's falloff, or cuts at its surface with a glowing rim; and the splats it
 * acts on, all of them unless limited. Its place is its volume's, moved in the viewport.
 */
const EffectInspector = ({ doc, index, edit, actions }: EffectInspectorProps) => {
    const effect = doc.elements?.effect?.[index];
    if (!effect) return null;
    const ep = (...keys: (string | number)[]) => ['elements', 'effect', index, ...keys];
    const placeholder = `Effect ${index}`;
    const type = EFFECT_TYPES.find((t) => t.value === effect.type);
    const volumes = (doc.elements?.volume ?? []).map((volume, i) => ({
        value: String(i),
        label: elementLabel(doc, 'volume', i)
    }));
    const splats = doc.elements?.splat ?? [];
    const limited = effect.splats !== undefined;
    const transition = effect.transition ?? { type: 'fade' };
    // a transition as written: none for a plain fade; the settings belong to their kind
    const setTransition = (next: HideTransition) =>
        edit(ep('transition'), next.type === 'fade' && Object.keys(next).length === 1 ? undefined : next);
    const falloff = doc.elements?.volume?.[effect.volume]?.falloff ?? 0;

    return (
        <>
            <PanelSection title={effect.name ?? placeholder} icon={type?.icon ?? 'effect'} actions={actions}>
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
                    title="The volume it acts in; its falloff fades the effect in from the shape's surface"
                    value={String(effect.volume)}
                    options={volumes}
                    onChange={(v) => edit(ep('volume'), Number(v))}
                />
            </PanelSection>

            <PanelSection title="Effect" icon="effect">
                <ValueToggleRow
                    label="Enabled"
                    title="Whether it acts. Events can switch it on and off."
                    value={effect.enabled ?? true}
                    target={{ effect: index }}
                    name="enabled"
                    states={['Off', 'On']}
                    onChange={(v) => edit(ep('enabled'), v ? undefined : false)}
                />
                <SliderRow
                    label="Fade (s)"
                    title="Seconds it takes to come on or go off when an event switches it; 0 at once"
                    value={effect.fade ?? 0}
                    min={0}
                    max={5}
                    step={0.1}
                    onChange={(v) => edit(ep('fade'), v || undefined)}
                />
                <ToggleRow
                    label="Invert"
                    title="Act on the gaussians outside the volume instead"
                    value={effect.invert ?? false}
                    onChange={(v) => edit(ep('invert'), v || undefined)}
                />
                {effect.type === 'move' && (
                    <SelectRow
                        label="Pivot"
                        title="The node whose movement from where it rests carries the gaussians, turning them about its origin: key it on the timeline, or move it with an event's set"
                        value={effect.node === undefined ? '' : String(effect.node)}
                        options={[
                            { value: '', label: 'None' },
                            ...doc.nodes.map((node, i) => ({ value: String(i), label: node.name ?? nodePlaceholder(doc, i) }))
                        ]}
                        onChange={(v) => edit(ep('node'), v === '' ? undefined : Number(v))}
                    />
                )}
                {effect.type === 'hide' && (
                    <SelectRow
                        label="Hide by"
                        title="How it hides across the volume's falloff, from shown at its surface to gone at the falloff's depth inside: moving the volume plays it through the splat. Cut cuts exactly at the surface instead, with a glowing rim"
                        value={transition.type}
                        options={HIDE_BY}
                        onChange={(type) => setTransition({ type })}
                    />
                )}
                {effect.type === 'hide' && transition.type === 'reveal' && (
                    <SliderRow
                        label="Softness"
                        title="How soft its edge is, as a share of the falloff"
                        value={transition.softness ?? 0.2}
                        min={0.01}
                        max={1}
                        step={0.01}
                        onChange={(softness) => setTransition({ ...transition, softness })}
                    />
                )}
                {effect.type === 'hide' && transition.type === 'scatter' && (
                    <SliderRow
                        label="Distance"
                        title="How far its gaussians fly, as a share of the falloff"
                        value={transition.distance ?? 1}
                        min={0.01}
                        max={4}
                        step={0.01}
                        onChange={(distance) => setTransition({ ...transition, distance })}
                    />
                )}
                {effect.type === 'hide' && transition.type === 'dissolve' && (
                    <SliderRow
                        label="Grain"
                        title="The size of the patches that go together, as a share of the falloff; 0 takes each gaussian alone"
                        value={transition.grain ?? 0}
                        min={0}
                        max={1}
                        step={0.01}
                        onChange={(grain) => setTransition({ ...transition, grain: grain || undefined })}
                    />
                )}
                {effect.type === 'hide' && transition.type === 'cut' && (
                    <>
                        <ColorRow
                            label="Rim colour"
                            title="The colour of the rim glowing along the cut"
                            value={transition.color ?? RIM_COLOR}
                            onChange={(color) => setTransition({ ...transition, color })}
                        />
                        <SliderRow
                            label="Glow"
                            title="The rim's brightness, a multiple of its colour; above 1 for bloom to catch it"
                            value={transition.glow ?? 1}
                            min={0}
                            max={8}
                            step={0.1}
                            onChange={(glow) => setTransition({ ...transition, glow })}
                        />
                        <SliderRow
                            label="Rim width (px)"
                            title="How wide the rim is on the screen; 0 for none"
                            value={transition.width ?? 2}
                            min={0}
                            max={10}
                            step={0.5}
                            onChange={(width) => setTransition({ ...transition, width })}
                        />
                    </>
                )}
                {effect.type === 'hide' && transition.type !== 'fade' && transition.type !== 'cut' && falloff === 0 && (
                    <p className="text-kit-secondary">Give the volume a falloff to see this: without one it cuts.</p>
                )}
            </PanelSection>

            {effect.type === 'wind' && (
                <PanelSection title="Wind" icon="modifier-wind">
                    {WIND_ROWS.map((r) => (
                        <SliderRow
                            key={r.key}
                            label={r.label}
                            title={r.title}
                            value={effect[r.key] ?? r.value}
                            min={r.min}
                            max={r.max}
                            step={r.step}
                            onChange={(v) => edit(ep(r.key), v)}
                        />
                    ))}
                </PanelSection>
            )}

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
                            label={elementLabel(doc, 'splat', i)}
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
