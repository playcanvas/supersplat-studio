import type { DynamicSkybox, ExperienceSettingsV3, Fog, Skybox } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { Button, ColorRow, PanelSection, PropertyRow, SelectInput, SelectRow, ToggleRow } from '../ui-kit';

import { ValueSliderRow } from './value-events';

type Edit = (path: Path, value: unknown) => void;

type SkyChoice = 'none' | 'image' | 'dynamic';

// A starting fog: light grey, nearly opaque 40 units away. Tools write explicit values
const DEFAULT_FOG: Fog = { color: [0.8, 0.85, 0.9], distance: 40 };

// what a set changes on the sky
const SKY = { setting: 'background.skybox' };

const CLOUDS: { value: NonNullable<DynamicSkybox['clouds']>; label: string }[] = [
    { value: 'none', label: 'None' },
    { value: 'flat', label: 'Flat' },
    { value: 'volumetric', label: 'Volumetric' }
];

type BackgroundPanelProps = {
    doc: ExperienceSettingsV3;
    edit: Edit;
    /** Asks for a skybox image to show; null outside a project opened from a folder. */
    onImport: (() => void) | null;
};

const BackgroundPanel = ({ doc, edit, onImport }: BackgroundPanelProps) => {
    const { background, rendering } = doc;
    const rp = (...keys: (string | number)[]) => ['rendering', ...keys];
    // its settings show and edit while it's off; a scene with none edits the default, off
    const fog: Fog = rendering.fog ?? { ...DEFAULT_FOG, enabled: false };
    const skybox = background.skybox;
    const images = doc.assets.image ?? [];
    const sp = (...keys: (string | number)[]) => ['background', 'skybox', ...keys];

    // switching type writes every value of the new type explicitly; an image with none in the
    // project asks for one
    const chooseSky = (choice: SkyChoice) => {
        let next: Skybox | undefined;
        if (choice === 'image' && images.length === 0) {
            onImport?.();
            return;
        }
        if (choice === 'image') {
            next = { type: 'image', image: 0, rotation: 0, brightness: 1, contrast: 1 };
        } else if (choice === 'dynamic') {
            next = {
                type: 'dynamic',
                timeOfDay: 12,
                clouds: 'none',
                cloudCoverage: 0.45,
                rotation: 0,
                brightness: 1,
                contrast: 1
            };
        }
        edit(['background', 'skybox'], next);
    };

    const skyOptions: { value: SkyChoice; label: string }[] = [
        { value: 'none', label: 'Colour only' },
        ...(images.length > 0 || onImport ? [{ value: 'image' as const, label: 'Image' }] : []),
        { value: 'dynamic', label: 'Dynamic sky' }
    ];

    return (
        <>
            {/* under the panel's own Background header */}
            <div className="kit-panel-section-content">
                <ColorRow label="Colour" value={background.color} onChange={(v) => edit(['background', 'color'], v)} />
                <SelectRow label="Skybox" value={skybox?.type ?? 'none'} options={skyOptions} onChange={chooseSky} />
                <ToggleRow
                    label="High precision"
                    title="Renders in floating point, so bright skies and bloom keep their range; whatever camera the scene is seen through"
                    value={rendering.highPrecisionRendering}
                    onChange={(v) => edit(rp('highPrecisionRendering'), v)}
                />
            </div>

            <PanelSection
                title="Fog"
                icon="fog"
                enabled={!!rendering.fog && rendering.fog.enabled !== false}
                onEnabledChange={(v) => {
                    // off keeps its settings; on is the default, so the flag goes
                    const { enabled: _, ...rest } = fog;
                    edit(rp('fog'), v ? rest : { ...rest, enabled: false });
                }}
            >
                <ColorRow label="Colour" value={fog.color} onChange={(v) => edit(rp('fog'), { ...fog, color: v })} />
                <ValueSliderRow
                    target={{ setting: 'rendering.fog' }}
                    name="distance"
                    label="Distance"
                    value={fog.distance}
                    min={1}
                    max={200}
                    step={0.5}
                    onChange={(v) => edit(rp('fog'), { ...fog, distance: Math.max(0.01, v) })}
                />
            </PanelSection>

            {skybox && (
                <PanelSection title={skybox.type === 'image' ? 'Image skybox' : 'Dynamic sky'} icon="sky">
                    {skybox.type === 'image' && (
                        <PropertyRow
                            label="Image"
                            title="An equirect image the scene is seen inside"
                            adornment={
                                <Button
                                    small
                                    icon="import"
                                    title={
                                        onImport
                                            ? 'Import an image: a .hdr, converted, or an RGBP .webp'
                                            : 'A project opened from a folder can add images'
                                    }
                                    disabled={!onImport}
                                    onClick={() => onImport?.()}
                                />
                            }
                        >
                            <SelectInput
                                value={String(skybox.image)}
                                options={images.map((image, i) => ({
                                    value: String(i),
                                    label: image.name ?? image.url
                                }))}
                                onChange={(v) => edit(sp('image'), Number(v))}
                            />
                        </PropertyRow>
                    )}
                    {skybox.type === 'dynamic' && (
                        <>
                            <ValueSliderRow
                                target={SKY}
                                name="timeOfDay"
                                label="Time of day"
                                value={skybox.timeOfDay ?? 12}
                                min={0}
                                max={24}
                                step={0.1}
                                onChange={(v) => edit(sp('timeOfDay'), v)}
                            />
                            <SelectRow
                                label="Clouds"
                                value={skybox.clouds ?? 'none'}
                                options={CLOUDS}
                                onChange={(v) => edit(sp('clouds'), v)}
                            />
                            <ValueSliderRow
                                target={SKY}
                                name="cloudCoverage"
                                label="Cloud coverage"
                                value={skybox.cloudCoverage ?? 0.45}
                                min={0}
                                max={1}
                                onChange={(v) => edit(sp('cloudCoverage'), v)}
                            />
                        </>
                    )}
                    <ValueSliderRow
                        target={SKY}
                        name="rotation"
                        label="Rotation"
                        value={skybox.rotation ?? 0}
                        min={-180}
                        max={180}
                        step={1}
                        onChange={(v) => edit(sp('rotation'), v)}
                    />
                    <ValueSliderRow
                        target={SKY}
                        name="brightness"
                        label="Brightness"
                        value={skybox.brightness ?? 1}
                        min={0}
                        max={4}
                        onChange={(v) => edit(sp('brightness'), v)}
                    />
                    <ValueSliderRow
                        target={SKY}
                        name="contrast"
                        label="Contrast"
                        value={skybox.contrast ?? 1}
                        min={0.25}
                        max={2}
                        onChange={(v) => edit(sp('contrast'), v)}
                    />
                </PanelSection>
            )}
        </>
    );
};

export { BackgroundPanel };
