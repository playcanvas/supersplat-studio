import type { ExperienceSettingsV3, Rendering } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { ColorRow, PanelSection, SelectRow, SliderRow, ToggleRow } from '../ui-kit';

import { ValueSliderRow } from './value-events';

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
            <PanelSection title="Rendering" icon="rendering">
                <SelectRow
                    label="Tonemapping"
                    value={rendering.tonemapping}
                    options={TONEMAPPING}
                    onChange={(v) => edit(p('tonemapping'), v)}
                />
                <ToggleRow
                    label="High precision"
                    value={rendering.highPrecisionRendering}
                    onChange={(v) => edit(p('highPrecisionRendering'), v)}
                />
            </PanelSection>

            <PanelSection
                title="Fog"
                icon="fog"
                enabled={!!rendering.fog}
                onEnabledChange={(v) => edit(p('fog'), v ? DEFAULT_FOG : undefined)}
            >
                {rendering.fog && (
                    <>
                        <ColorRow
                            label="Colour"
                            value={rendering.fog.color}
                            onChange={(v) => edit(p('fog', 'color'), v)}
                        />
                        <ValueSliderRow
                            target={{ setting: 'rendering.fog' }}
                            name="distance"
                            label="Distance"
                            value={rendering.fog.distance}
                            min={1}
                            max={200}
                            step={0.5}
                            onChange={(v) => edit(p('fog', 'distance'), Math.max(0.01, v))}
                        />
                    </>
                )}
            </PanelSection>

            <PanelSection
                title="Sharpness"
                icon="sharpness"
                enabled={fx.sharpness.enabled}
                onEnabledChange={(v) => edit(fxp('sharpness', 'enabled'), v)}
            >
                <SliderRow
                    label="Amount"
                    value={fx.sharpness.amount}
                    min={0}
                    max={1}
                    onChange={(v) => edit(fxp('sharpness', 'amount'), v)}
                />
            </PanelSection>

            <PanelSection
                title="Bloom"
                icon="bloom"
                enabled={fx.bloom.enabled}
                onEnabledChange={(v) => edit(fxp('bloom', 'enabled'), v)}
            >
                <SliderRow
                    label="Intensity"
                    value={fx.bloom.intensity}
                    min={0}
                    max={0.5}
                    onChange={(v) => edit(fxp('bloom', 'intensity'), v)}
                />
                <SliderRow
                    label="Blur level"
                    value={fx.bloom.blurLevel}
                    min={1}
                    max={16}
                    step={1}
                    onChange={(v) => edit(fxp('bloom', 'blurLevel'), v)}
                />
            </PanelSection>

            <PanelSection
                title="Grading"
                icon="grading"
                enabled={fx.grading.enabled}
                onEnabledChange={(v) => edit(fxp('grading', 'enabled'), v)}
            >
                <SliderRow
                    label="Brightness"
                    value={fx.grading.brightness}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('grading', 'brightness'), v)}
                />
                <SliderRow
                    label="Contrast"
                    value={fx.grading.contrast}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('grading', 'contrast'), v)}
                />
                <SliderRow
                    label="Saturation"
                    value={fx.grading.saturation}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('grading', 'saturation'), v)}
                />
                <ColorRow label="Tint" value={fx.grading.tint} onChange={(v) => edit(fxp('grading', 'tint'), v)} />
            </PanelSection>

            <PanelSection
                title="Vignette"
                icon="vignette"
                enabled={fx.vignette.enabled}
                onEnabledChange={(v) => edit(fxp('vignette', 'enabled'), v)}
            >
                <SliderRow
                    label="Intensity"
                    value={fx.vignette.intensity}
                    min={0}
                    max={1}
                    onChange={(v) => edit(fxp('vignette', 'intensity'), v)}
                />
                <SliderRow
                    label="Inner"
                    value={fx.vignette.inner}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('vignette', 'inner'), v)}
                />
                <SliderRow
                    label="Outer"
                    value={fx.vignette.outer}
                    min={0}
                    max={3}
                    onChange={(v) => edit(fxp('vignette', 'outer'), v)}
                />
                <SliderRow
                    label="Curvature"
                    value={fx.vignette.curvature}
                    min={0.01}
                    max={10}
                    onChange={(v) => edit(fxp('vignette', 'curvature'), v)}
                />
            </PanelSection>

            <PanelSection
                title="Fringing"
                icon="fringing"
                enabled={fx.fringing.enabled}
                onEnabledChange={(v) => edit(fxp('fringing', 'enabled'), v)}
            >
                <SliderRow
                    label="Intensity"
                    value={fx.fringing.intensity}
                    min={0}
                    max={100}
                    step={0.5}
                    onChange={(v) => edit(fxp('fringing', 'intensity'), v)}
                />
            </PanelSection>
        </>
    );
};

export { LookPanel };
