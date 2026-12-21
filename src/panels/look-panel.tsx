import type { Look } from '@playcanvas/supersplat-viewer/settings';
import { useEffect, useState } from 'react';

import type { Path } from '../scene/edit';
import { deleteLook, duplicateLook, lookCameras, lookName } from '../scene/looks';
import { elementLabel } from '../scene/names';
import type { Scene } from '../scene/ops';
import {
    ColorRow,
    PanelHeader,
    PanelHeaderButton,
    PanelSection,
    PropertyRow,
    SelectInput,
    SelectRow,
    SliderRow,
    TextRow
} from '../ui-kit';

type Edit = (path: Path, value: unknown) => void;

const TONEMAPPING: { value: Look['tonemapping']; label: string }[] = [
    { value: 'linear', label: 'Linear' },
    { value: 'filmic', label: 'Filmic' },
    { value: 'hejl', label: 'Hejl' },
    { value: 'aces', label: 'ACES' },
    { value: 'aces2', label: 'ACES 2' },
    { value: 'neutral', label: 'Neutral' }
];

type LookPanelProps = {
    scene: Scene;
    edit: Edit;
    /** A structural edit, or the reason it was refused. */
    apply: (result: Scene | string) => void;
    /** The look it opens on; null for the start camera's. */
    initial: number | null;
    /** The look it edits, for the view to show while it is open; null once it closes. */
    onEditing: (look: number | null) => void;
};

/**
 * The scene's looks, one shown at a time: its name, tone mapping and post effects, and which
 * cameras take it. Which look the panel edits is chosen in its header, apart from the look's own
 * rows. A look is copied to make another, and removed unless it is the only one. While it is open,
 * the view shows the look it edits.
 */
const LookPanel = ({ scene, edit, apply, initial, onEditing }: LookPanelProps) => {
    const { doc } = scene;
    // the look asked for, else the start camera's, as the view shows it
    const [chosen, setChosen] = useState(
        () => initial ?? doc.elements?.camera?.[doc.start?.camera ?? 0]?.look ?? 0
    );
    const index = Math.min(chosen, doc.looks.length - 1);
    // the view shows it while the panel is open
    useEffect(() => onEditing(index), [index, onEditing]);
    useEffect(() => () => onEditing(null), [onEditing]);
    const look = doc.looks[index];
    const fx = look.postEffects;
    const p = (...keys: (string | number)[]) => ['looks', index, ...keys];
    const fxp = (...keys: (string | number)[]) => p('postEffects', ...keys);
    const several = doc.looks.length > 1;
    const cameras = lookCameras(doc, index).map((i) => elementLabel(doc, 'camera', i));

    return (
        <>
            <PanelHeader icon="colors" title="Look">
                {several && (
                    <span className="look-picker">
                        <SelectInput
                            label="Look to edit"
                            value={String(index)}
                            options={doc.looks.map((_, i) => ({ value: String(i), label: lookName(doc, i) }))}
                            onChange={(v) => setChosen(Number(v))}
                        />
                    </span>
                )}
                <PanelHeaderButton
                    icon="copy"
                    label="Duplicate look"
                    title="A copy of this look, for a camera to take"
                    onClick={() => {
                        const added = duplicateLook(scene, index);
                        apply(added.scene);
                        setChosen(added.index);
                    }}
                />
                {several && (
                    <PanelHeaderButton
                        icon="delete"
                        label="Delete look"
                        title="Its cameras take the first look"
                        onClick={() => {
                            apply(deleteLook(scene, index));
                            setChosen(Math.max(0, index - 1));
                        }}
                    />
                )}
            </PanelHeader>
            <div className="panel">
                <div className="kit-panel-section-content">
                    <TextRow
                        label="Name"
                        value={look.name ?? ''}
                        placeholder={`Look ${index}`}
                        onChange={(v) => edit(p('name'), v || undefined)}
                    />
                    <SelectRow
                        label="Tone mapping"
                        value={look.tonemapping}
                        options={TONEMAPPING}
                        onChange={(v) => edit(p('tonemapping'), v)}
                    />
                    {several && (
                        <PropertyRow label="Cameras" title="The cameras that take this look">
                            <span className="truncate text-kit-secondary">{cameras.join(', ') || 'None'}</span>
                        </PropertyRow>
                    )}
                </div>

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
            </div>
        </>
    );
};

export { LookPanel };
