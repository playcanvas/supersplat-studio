import type { VolumeShape } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { changeShape, VOLUME_SHAPES } from '../scene/volume';
import type { ShapeType } from '../scene/volume';
import { NumericInput, PanelSection, PropertyRow, SelectRow } from '../ui-kit';

import { PlaceButton } from './place-button';

type ShapeSectionProps = {
    shape: VolumeShape;
    /** Where the shape is in the document. */
    path: Path;
    edit: (path: Path, value: unknown) => void;
    /** Whether Place is armed on it. */
    placing: boolean;
    /** Arms Place on it, or disarms it; absent until the scene has loaded. */
    onPlace?: () => void;
};

/**
 * One of a volume's shapes: its kind and size, in its node's space. Changing the kind converts
 * the size, as the SuperSplat editor does. Its place is its node's, moved in the viewport or put
 * down with Place.
 */
const ShapeSection = ({ shape, path, edit, placing, onPlace }: ShapeSectionProps) => {
    const size = (key: string, label: string, value: number, onChange: (v: number) => void) => (
        <PropertyRow key={key} label={label}>
            <NumericInput
                label={label}
                value={value}
                min={0.001}
                onChange={(v) => {
                    if (v > 0) onChange(v);
                }}
            />
        </PropertyRow>
    );
    return (
        <PanelSection title="Shape" icon={VOLUME_SHAPES.find((s) => s.value === shape.shape)?.icon ?? 'node-box'}>
            <SelectRow
                label="Shape"
                value={shape.shape}
                options={VOLUME_SHAPES}
                onChange={(kind: ShapeType) => edit(path, changeShape(shape, kind))}
            />
            {shape.shape === 'box' &&
                (['X', 'Y', 'Z'] as const).map((axis, i) =>
                    size(axis, `Size ${axis}`, shape.halfExtents[i] * 2, (v) => {
                        const halfExtents: [number, number, number] = [...shape.halfExtents];
                        halfExtents[i] = v / 2;
                        edit([...path, 'halfExtents'], halfExtents);
                    })
                )}
            {shape.shape !== 'box' && size('radius', 'Radius', shape.radius, (v) => edit([...path, 'radius'], v))}
            {shape.shape !== 'box' &&
                shape.shape !== 'sphere' &&
                size('height', 'Height', shape.height, (v) => edit([...path, 'height'], v))}
            <PlaceButton placing={placing} onPlace={onPlace} />
        </PanelSection>
    );
};

export { ShapeSection };
