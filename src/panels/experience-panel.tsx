import { isLocked } from '@playcanvas/supersplat-viewer/settings';

import { moveAnimation } from '../scene/anim-ops';
import { movedCameras } from '../scene/animation';
import type { Path } from '../scene/edit';
import { setStarted } from '../scene/events';
import { elementLabel } from '../scene/names';
import type { Scene, Selection } from '../scene/ops';
import { ActionRow, Button, OrderList, PanelSection, PropertyRow, SelectRow, Toggle } from '../ui-kit';

type ExperiencePanelProps = {
    scene: Scene;
    edit: (path: Path, value: unknown) => void;
    /** A structural edit. */
    apply: (result: Scene | string) => void;
    onSelect: (selection: Selection) => void;
};

/**
 * The experience as a whole: the camera live first; the animations in order, each playing at
 * start or not and in the visitor's timeline or not, their order picking the one the visitor's
 * timeline shows first; and the camera annotations frame themselves with, its settings theirs.
 *
 * @param props - The scene and how it's edited.
 * @returns The panel's sections.
 */
const ExperiencePanel = ({ scene, edit, apply, onSelect }: ExperiencePanelProps) => {
    const { doc } = scene;
    const cameras = doc.elements?.camera ?? [];
    const animations = doc.animations ?? [];
    const started = doc.start?.animations ?? [];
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
                    <OrderList
                        label="Animations"
                        columns={[
                            { label: 'Plays at start', title: 'Plays when the experience starts' },
                            {
                                label: 'In visitor timeline',
                                title: "Listed in the viewer's timeline, where visitors play, pause and scrub it; others run only when started. Drag to order: the visitor's timeline shows first the first listed that plays at start"
                            }
                        ]}
                        onMove={(from, to) => apply(moveAnimation(scene, from, to))}
                        onSelect={(key) => onSelect({ kind: 'animation', id: key })}
                        rows={animations.map((animation, i) => {
                            const name = animation.name ?? `Animation ${i}`;
                            // the cameras it moves, one of which the experience must open on for it to be seen
                            const moved = movedCameras(doc, animation);
                            const unseen =
                                started.includes(i) && moved.length > 0 && !moved.includes(doc.start?.camera ?? -1);
                            return {
                                key: scene.ids.animations[i].id,
                                label: name,
                                icon: 'play',
                                tone: unseen ? 'warning' : undefined,
                                title: unseen
                                    ? `It moves ${moved.map((c) => elementLabel(doc, 'camera', c)).join(', ')}, none of which is the start camera, so it plays unseen until something makes one live`
                                    : undefined,
                                cells: [
                                    <Toggle
                                        key="start"
                                        label={`${name} plays at start`}
                                        value={started.includes(i)}
                                        onChange={(on) => edit(['start'], setStarted(doc, i, on).start)}
                                    />,
                                    <Toggle
                                        key="timeline"
                                        label={`${name} in the visitor's timeline`}
                                        value={animation.controllable}
                                        // the visitor's timeline lists it by name, so one it lists keeps one
                                        onChange={(on) =>
                                            edit(['animations', i], {
                                                ...animation,
                                                controllable: on,
                                                name: animation.name ?? (on ? name : undefined)
                                            })
                                        }
                                    />
                                ]
                            };
                        })}
                    />
                ) : (
                    <PropertyRow label="Animations">None yet: add one in the timeline</PropertyRow>
                )}
            </PanelSection>
            <PanelSection title="Annotations" icon="annotation">
                <SelectRow
                    label="Camera"
                    title="The camera annotations frame themselves with: opening one makes it live at the annotation's view, its look, transition, modes and orbit limits theirs. The live camera, by default, flies to the view where the visitor moves it. An annotation can name a camera of its own instead"
                    value={doc.annotationCamera === undefined ? '' : String(doc.annotationCamera)}
                    options={[
                        { value: '', label: 'The live camera' },
                        // one the visitor moves, which can arrive at each annotation's view
                        ...cameras.flatMap((c, i) =>
                            isLocked(c) ? [] : [{ value: String(i), label: elementLabel(doc, 'camera', i) }]
                        )
                    ]}
                    onChange={(v) => edit(['annotationCamera'], v === '' ? undefined : Number(v))}
                />
                {doc.annotationCamera !== undefined && cameras[doc.annotationCamera] && (
                    <ActionRow>
                        <Button
                            icon="camera-panel"
                            title="Select the annotation camera, to edit its look, transition, modes and limits"
                            onClick={() =>
                                onSelect({
                                    kind: 'element',
                                    type: 'camera',
                                    id: scene.ids.elements.camera[doc.annotationCamera!]
                                })
                            }
                        >
                            Edit camera
                        </Button>
                    </ActionRow>
                )}
            </PanelSection>
        </>
    );
};

export { ExperiencePanel };
