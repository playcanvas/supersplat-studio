import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import { splatMoves } from '../scene/collision';
import type { CollisionState } from '../scene/collision';
import type { CollisionFile } from '../scene/collision-files';
import type { Path } from '../scene/edit';
import { elementLabel } from '../scene/names';
import type { IdTable } from '../scene/ops';
import type { CollisionBuild, CollisionSettings, SceneType } from '../scene/studio-file';
import {
    Button,
    NumericInput,
    PanelSection,
    PropertyRow,
    SelectInput,
    SelectRow,
    SliderRow,
    TextRow,
    ToggleRow,
    VectorInput
} from '../ui-kit';

type CollisionInspectorProps = {
    doc: ExperienceSettingsV3;
    ids: IdTable;
    /** The collision's index in `elements.collision`. */
    index: number;
    edit: (path: Path, value: unknown) => void;
    /** The project's generated collision: in use while the collision points at its url. */
    record: CollisionBuild<string> | null;
    /** Where the generated collision stands; null when it isn't generated. */
    state: CollisionState | null;
    /** The collision pointed at a file the project has. */
    onFile: (file: CollisionFile) => void;
    /** Asks for a new file to point it at; null outside a project opened from a folder. */
    onChoose: (() => void) | null;
    /** Switches it to generated; null outside a project opened from a folder. */
    onGenerate: (() => void) | null;
    /** Its generation settings changed. */
    onSettings: (change: Partial<CollisionSettings<string>>) => void;
    /** Moves its seed to where the view is; null before the scene has loaded. */
    onSeedAtView: (() => void) | null;
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

const GENERATED = 'generated';

// the viewer's defaults for the lighting's highlight expansion
const HIGHLIGHT_CUTOFF = 0.8;
const HIGHLIGHT_MAX = 64;

const STATES: Record<CollisionState, string> = {
    current: 'Generated from the splats and its settings as they are.',
    stale: 'Out of date: the splats, its volumes or its settings have changed. Build generates it again.',
    unbuilt: 'Not generated yet, so walk mode has nothing to keep to. Build generates it.'
};

const SCENES: { value: SceneType; label: string }[] = [
    { value: 'indoor', label: 'Indoor' },
    { value: 'outdoor', label: 'Outdoor' },
    { value: 'object', label: 'Object' }
];

/**
 * The scene's collision, which walk mode keeps to: generated from the splats, or one of the
 * project's voxel pairs and meshes, or a new one copied in. Generated, it's built from the splats
 * chosen, inside its include volume and outside its exclude, filled and carved for its kind of scene
 * from its seed.
 */
const CollisionInspector = ({
    doc,
    ids,
    index,
    edit,
    record,
    state,
    onFile,
    onChoose,
    onGenerate,
    onSettings,
    onSeedAtView,
    actions
}: CollisionInspectorProps) => {
    const collision = doc.elements?.collision?.[index];
    if (!collision) return null;
    const url = 'voxel' in collision ? doc.assets.voxel?.[collision.voxel]?.url : undefined;
    const generated = !!record && url === record.url;
    // each file the project has, by table and index, but the generated voxels
    const files = (['voxel', 'mesh'] as const).flatMap((kind) =>
        (doc.assets[kind] ?? []).flatMap((asset, i) =>
            kind === 'voxel' && asset.url === record?.url
                ? []
                : [{ value: `${kind}:${i}`, label: asset.url, file: { kind, url: asset.url } }]
        )
    );
    const options = [...(onGenerate || generated ? [{ value: GENERATED, label: 'Generated' }] : []), ...files];
    const value = generated ? GENERATED : 'voxel' in collision ? `voxel:${collision.voxel}` : `mesh:${collision.mesh}`;

    // a volume picked by id, or none
    const volumes = [
        { value: '', label: 'None' },
        ...(ids.elements.volume ?? []).map((id, i) => ({ value: id, label: elementLabel(doc, 'volume', i) }))
    ];
    const volumeRow = (label: string, title: string, key: 'include' | 'exclude') => {
        const ref = record?.settings[key];
        return (
            <PropertyRow label={label} title={title}>
                <SelectInput
                    value={ref && ids.elements.volume?.includes(ref) ? ref : ''}
                    options={volumes}
                    onChange={(v) => onSettings({ [key]: v || undefined })}
                />
            </PropertyRow>
        );
    };

    return (
        <>
            <PanelSection title="Collision" icon="collision" actions={actions}>
                <TextRow
                    label="Name"
                    value={collision.name ?? ''}
                    placeholder={elementLabel(doc, 'collision', index, false)}
                    onChange={(v) => edit(['elements', 'collision', index, 'name'], v || undefined)}
                />
                <PropertyRow
                    label="File"
                    title="What walk mode keeps to: voxels generated from the splats, or a voxel pair or mesh. Walk it in play mode to check it"
                    adornment={
                        <Button
                            small
                            icon="import"
                            title={
                                onChoose
                                    ? 'Choose a new file: a .glb, or a .voxel.json with its .voxel.bin'
                                    : 'A project opened from a folder can add collision files'
                            }
                            disabled={!onChoose}
                            onClick={() => onChoose?.()}
                        />
                    }
                >
                    <SelectInput
                        value={value}
                        options={options}
                        onChange={(v) => {
                            if (v === GENERATED) {
                                onGenerate?.();
                                return;
                            }
                            const file = files.find((f) => f.value === v)?.file;
                            if (file) onFile(file);
                        }}
                    />
                </PropertyRow>
                <p className="used-by">
                    {generated && state
                        ? STATES[state]
                        : 'It sits where its file puts it in the scene: moving its node doesn’t move it yet.'}
                </p>
            </PanelSection>

            {'voxel' in collision && (
                <PanelSection title="Lighting">
                    <SliderRow
                        label="Cutoff"
                        title="Most captures clip their brightest colours at 1: from this brightness up, the voxels' colours are expanded to light the scene's meshes"
                        value={collision.lighting?.cutoff ?? HIGHLIGHT_CUTOFF}
                        min={0}
                        max={0.99}
                        step={0.01}
                        onChange={(v) => edit(['elements', 'collision', index, 'lighting', 'cutoff'], v)}
                    />
                    <PropertyRow
                        label="Max"
                        title="What a colour at full brightness becomes as light, with no upper limit; 1 expands nothing"
                    >
                        <NumericInput
                            label="Max"
                            value={collision.lighting?.max ?? HIGHLIGHT_MAX}
                            min={1}
                            precision={0}
                            step={1}
                            onChange={(v) => edit(['elements', 'collision', index, 'lighting', 'max'], v)}
                        />
                    </PropertyRow>
                </PanelSection>
            )}

            {generated && (
                <PanelSection title="Generated from">
                    <SelectRow
                        label="Scene"
                        title="How the voxels are filled and carved: Indoor seals an enclosed space, Outdoor fills from the ground up, Object keeps one thing and fills nothing"
                        value={record.settings.scene}
                        options={SCENES}
                        onChange={(scene) => onSettings({ scene })}
                    />
                    <PropertyRow
                        label="Seed"
                        title="A walkable point, in its node's space, where filling and carving start; the parts of the scene connected to it are kept"
                        adornment={
                            <Button
                                small
                                icon="camera-panel"
                                title={
                                    onSeedAtView
                                        ? 'Put it where the view is'
                                        : 'The seed can go where the view is once the scene has loaded'
                                }
                                disabled={!onSeedAtView}
                                onClick={() => onSeedAtView?.()}
                            />
                        }
                    >
                        <VectorInput
                            value={record.settings.seed}
                            precision={3}
                            step={0.1}
                            onChange={(seed) => onSettings({ seed })}
                        />
                    </PropertyRow>
                    {volumeRow('Include', 'Only the gaussians inside this volume are voxelised', 'include')}
                    {volumeRow('Exclude', 'The gaussians inside this volume are left out', 'exclude')}
                    {(doc.elements?.splat ?? []).map((_, i) => {
                        const id = ids.elements.splat[i];
                        const chosen = record.settings.splats.includes(id);
                        const moves = splatMoves(doc, i);
                        return (
                            <ToggleRow
                                key={id}
                                label={elementLabel(doc, 'splat', i)}
                                title={
                                    moves
                                        ? `${moves}: voxels are generated once, where it starts`
                                        : 'Voxels are generated from it'
                                }
                                value={chosen}
                                disabled={!!moves && !chosen}
                                onChange={(on) =>
                                    onSettings({
                                        splats: on
                                            ? ids.elements.splat.filter(
                                                  (s) => s === id || record.settings.splats.includes(s)
                                              )
                                            : record.settings.splats.filter((s) => s !== id)
                                    })
                                }
                            />
                        );
                    })}
                </PanelSection>
            )}
        </>
    );
};

export { CollisionInspector };
