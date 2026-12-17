import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { setStarted } from '../scene/events';
import { elementLabel } from '../scene/names';
import { PanelSection, PropertyRow, SelectRow, ToggleRow } from '../ui-kit';

type StartPanelProps = {
    doc: ExperienceSettingsV3;
    edit: (path: Path, value: unknown) => void;
};

/**
 * What the experience starts on, the document's `start`: the camera that is live first, the
 * animations that play, and the one the viewer's timeline shows first. Starting an animation that
 * moves a camera makes that camera the start camera, since animations never make a camera live.
 *
 * @param props - The document and how it's edited.
 * @returns The panel's sections.
 */
const StartPanel = ({ doc, edit }: StartPanelProps) => {
    const cameras = doc.elements?.camera ?? [];
    const animations = doc.animations ?? [];
    const started = doc.start?.animations ?? [];
    const label = (i: number) => animations[i].name ?? `Animation ${i}`;
    // the timeline lists the controllable ones; with none chosen it shows the first that starts
    const listed = animations.flatMap((a, i) => (a.controllable ? [i] : []));
    const firstOptions = [
        { value: '', label: 'The first that starts' },
        ...listed.map((i) => ({ value: String(i), label: label(i) }))
    ];

    return (
        <>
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
            <PanelSection title="Animations" icon="play">
                {animations.length ? (
                    animations.map((_, i) => (
                        <ToggleRow
                            key={i}
                            label={label(i)}
                            title="Plays when the experience starts. One that moves a camera makes that camera the start camera"
                            value={started.includes(i)}
                            onChange={(on) => edit(['start'], setStarted(doc, i, on).start)}
                        />
                    ))
                ) : (
                    <PropertyRow label="Plays on start">No animation yet</PropertyRow>
                )}
                {listed.length > 0 && (
                    <SelectRow
                        label="Shown first"
                        title="The animation the viewer's timeline shows when the experience starts, among those it lists"
                        value={doc.start?.timeline === undefined ? '' : String(doc.start.timeline)}
                        options={firstOptions}
                        onChange={(v) => {
                            const next = { ...doc.start };
                            if (v === '') delete next.timeline;
                            else next.timeline = Number(v);
                            edit(['start'], next);
                        }}
                    />
                )}
            </PanelSection>
        </>
    );
};

export { StartPanel };
