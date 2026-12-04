import type { ExperienceSettingsV3, Rendering } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { ColorField, Section, Select, Slider, Toggle } from '../ui/fields';

type Edit = (path: Path, value: unknown) => void;

const TONEMAPPING: { value: Rendering['tonemapping']; label: string }[] = [
    { value: 'none', label: 'None' },
    { value: 'linear', label: 'Linear' },
    { value: 'filmic', label: 'Filmic' },
    { value: 'hejl', label: 'Hejl' },
    { value: 'aces', label: 'ACES' },
    { value: 'aces2', label: 'ACES 2' },
    { value: 'neutral', label: 'Neutral' }
];

// A starting fog: light grey, nearly opaque 40 units away. Tools write explicit values
const DEFAULT_FOG = { color: [0.8, 0.85, 0.9], distance: 40 };

const LookPanel = ({ doc, edit }: { doc: ExperienceSettingsV3; edit: Edit }) => {
    const { rendering } = doc;
    const fx = rendering.postEffects;
    const p = (...keys: (string | number)[]) => ['rendering', ...keys];
    const fxp = (...keys: (string | number)[]) => p('postEffects', ...keys);

    return (
        <>
            <Section title="Rendering">
                <Select
                    label="Tonemapping"
                    value={rendering.tonemapping}
                    options={TONEMAPPING}
                    onChange={(v) => edit(p('tonemapping'), v)}
                />
                <Toggle
                    label="High precision"
                    value={rendering.highPrecisionRendering}
                    onChange={(v) => edit(p('highPrecisionRendering'), v)}
                />
            </Section>

            <Section title="Fog">
                <Toggle
                    label="Enabled"
                    value={!!rendering.fog}
                    onChange={(v) => edit(p('fog'), v ? DEFAULT_FOG : undefined)}
                />
                {rendering.fog && (
                    <>
                        <ColorField
                            label="Colour"
                            value={rendering.fog.color}
                            onChange={(v) => edit(p('fog', 'color'), v)}
                        />
                        <Slider
                            label="Distance"
                            value={rendering.fog.distance}
                            min={1}
                            max={200}
                            step={0.5}
                            onChange={(v) => edit(p('fog', 'distance'), Math.max(0.01, v))}
                        />
                    </>
                )}
            </Section>

            <Section title="Sharpness">
                <Toggle
                    label="Enabled"
                    value={fx.sharpness.enabled}
                    onChange={(v) => edit(fxp('sharpness', 'enabled'), v)}
                />
                <Slider
                    label="Amount"
                    value={fx.sharpness.amount}
                    min={0}
                    max={1}
                    onChange={(v) => edit(fxp('sharpness', 'amount'), v)}
                />
            </Section>

            <Section title="Bloom">
                <Toggle label="Enabled" value={fx.bloom.enabled} onChange={(v) => edit(fxp('bloom', 'enabled'), v)} />
                <Slider
                    label="Intensity"
                    value={fx.bloom.intensity}
                    min={0}
                    max={0.5}
                    onChange={(v) => edit(fxp('bloom', 'intensity'), v)}
                />
                <Slider
                    label="Blur level"
                    value={fx.bloom.blurLevel}
                    min={1}
                    max={16}
                    step={1}
                    onChange={(v) => edit(fxp('bloom', 'blurLevel'), v)}
                />
            </Section>

            <Section title="Grading">
                <Toggle
                    label="Enabled"
                    value={fx.grading.enabled}
                    onChange={(v) => edit(fxp('grading', 'enabled'), v)}
                />
                <Slider
                    label="Brightness"
                    value={fx.grading.brightness}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('grading', 'brightness'), v)}
                />
                <Slider
                    label="Contrast"
                    value={fx.grading.contrast}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('grading', 'contrast'), v)}
                />
                <Slider
                    label="Saturation"
                    value={fx.grading.saturation}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('grading', 'saturation'), v)}
                />
                <ColorField label="Tint" value={fx.grading.tint} onChange={(v) => edit(fxp('grading', 'tint'), v)} />
            </Section>

            <Section title="Vignette">
                <Toggle
                    label="Enabled"
                    value={fx.vignette.enabled}
                    onChange={(v) => edit(fxp('vignette', 'enabled'), v)}
                />
                <Slider
                    label="Intensity"
                    value={fx.vignette.intensity}
                    min={0}
                    max={1}
                    onChange={(v) => edit(fxp('vignette', 'intensity'), v)}
                />
                <Slider
                    label="Inner"
                    value={fx.vignette.inner}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('vignette', 'inner'), v)}
                />
                <Slider
                    label="Outer"
                    value={fx.vignette.outer}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('vignette', 'outer'), v)}
                />
                <Slider
                    label="Curvature"
                    value={fx.vignette.curvature}
                    min={0.01}
                    max={10}
                    onChange={(v) => edit(fxp('vignette', 'curvature'), v)}
                />
            </Section>

            <Section title="Fringing">
                <Toggle
                    label="Enabled"
                    value={fx.fringing.enabled}
                    onChange={(v) => edit(fxp('fringing', 'enabled'), v)}
                />
                <Slider
                    label="Intensity"
                    value={fx.fringing.intensity}
                    min={0}
                    max={100}
                    step={0.5}
                    onChange={(v) => edit(fxp('fringing', 'intensity'), v)}
                />
            </Section>
        </>
    );
};

export { LookPanel };
