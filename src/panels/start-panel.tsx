import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { elementLabel } from '../scene/names';
import { PanelSection, PropertyRow, SelectRow } from '../ui-kit';

type StartPanelProps = {
    doc: ExperienceSettingsV3;
    edit: (path: Path, value: unknown) => void;
};

/**
 * What the experience starts on: the camera live first, one choice for the whole scene. Whether an
 * animation plays at start is the animation's own, in its inspector.
 *
 * @param props - The document and how it's edited.
 * @returns The panel's sections.
 */
const StartPanel = ({ doc, edit }: StartPanelProps) => {
    const cameras = doc.elements?.camera ?? [];
    return (
        <PanelSection title="Camera" icon="camera-panel">
            {cameras.length ? (
                <SelectRow
                    label="Start camera"
                    title="The camera live when the experience starts. Animations move cameras but never make one live: to open on a tour, start on its locked camera"
                    value={doc.start?.camera === undefined ? '' : String(doc.start.camera)}
                    options={cameras.map((_, i) => ({ value: String(i), label: elementLabel(doc, 'camera', i) }))}
                    onChange={(v) => edit(['start', 'camera'], Number(v))}
                />
            ) : (
                <PropertyRow label="Start camera">No camera yet</PropertyRow>
            )}
        </PanelSection>
    );
};

export { StartPanel };
