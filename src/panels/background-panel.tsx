import type { DynamicSkybox, ExperienceSettingsV3, Skybox } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { ColorRow, PanelSection, SelectRow } from '../ui-kit';

import { ValueSliderRow } from './value-events';

type Edit = (path: Path, value: unknown) => void;

type SkyChoice = 'none' | 'image' | 'dynamic';

// what a set changes on the sky
const SKY = { setting: 'background.skybox' };

const CLOUDS: { value: NonNullable<DynamicSkybox['clouds']>; label: string }[] = [
    { value: 'none', label: 'None' },
    { value: 'flat', label: 'Flat' },
    { value: 'volumetric', label: 'Volumetric' }
];

const BackgroundPanel = ({ doc, edit }: { doc: ExperienceSettingsV3; edit: Edit }) => {
    const { background } = doc;
    const skybox = background.skybox;
    const images = doc.assets.image ?? [];
    const sp = (...keys: (string | number)[]) => ['background', 'skybox', ...keys];

    // switching type writes every value of the new type explicitly
    const chooseSky = (choice: SkyChoice) => {
        let next: Skybox | undefined;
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
        ...(images.length > 0 ? [{ value: 'image' as const, label: 'Image' }] : []),
        { value: 'dynamic', label: 'Dynamic sky' }
    ];

    return (
        <>
            <PanelSection title="Background" icon="image">
                <ColorRow label="Colour" value={background.color} onChange={(v) => edit(['background', 'color'], v)} />
                <SelectRow label="Skybox" value={skybox?.type ?? 'none'} options={skyOptions} onChange={chooseSky} />
            </PanelSection>

            {skybox && (
                <PanelSection title={skybox.type === 'image' ? 'Image skybox' : 'Dynamic sky'} icon="sky">
                    {skybox.type === 'image' && (
                        <SelectRow
                            label="Image"
                            value={String(skybox.image)}
                            options={images.map((image, i) => ({ value: String(i), label: image.name ?? image.url }))}
                            onChange={(v) => edit(sp('image'), Number(v))}
                        />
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
