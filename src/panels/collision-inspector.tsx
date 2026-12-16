import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import type { CollisionFile } from '../scene/collision-files';
import type { Path } from '../scene/edit';
import { elementLabel } from '../scene/names';
import { Button, PanelSection, PropertyRow, SelectInput, TextRow } from '../ui-kit';

type CollisionInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The collision's index in `elements.collision`. */
    index: number;
    edit: (path: Path, value: unknown) => void;
    /** The collision pointed at a file the project has. */
    onFile: (file: CollisionFile) => void;
    /** Asks for a new file to point it at; null outside a project opened from a folder. */
    onChoose: (() => void) | null;
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

/**
 * The scene's collision, which walk mode keeps to: its file, one of the project's voxel pairs and
 * meshes, or a new one copied in.
 */
const CollisionInspector = ({ doc, index, edit, onFile, onChoose, actions }: CollisionInspectorProps) => {
    const collision = doc.elements?.collision?.[index];
    if (!collision) return null;
    // each file the project has, by table and index
    const files = (['voxel', 'mesh'] as const).flatMap((kind) =>
        (doc.assets[kind] ?? []).map((asset, i) => ({
            value: `${kind}:${i}`,
            label: asset.url,
            file: { kind, url: asset.url }
        }))
    );
    const value = 'voxel' in collision ? `voxel:${collision.voxel}` : `mesh:${collision.mesh}`;
    return (
        <PanelSection title="Collision" icon="collision" actions={actions}>
            <TextRow
                label="Name"
                value={collision.name ?? ''}
                placeholder={elementLabel(doc, 'collision', index, false)}
                onChange={(v) => edit(['elements', 'collision', index, 'name'], v || undefined)}
            />
            <PropertyRow
                label="File"
                title="What walk mode keeps to: a voxel pair or a mesh. Walk it in play mode to check it"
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
                    options={files}
                    onChange={(v) => {
                        const file = files.find((f) => f.value === v)?.file;
                        if (file) onFile(file);
                    }}
                />
            </PropertyRow>
            <p className="used-by">
                It sits where its file puts it in the scene: moving its node doesn&apos;t move it yet.
            </p>
        </PanelSection>
    );
};

export { CollisionInspector };
