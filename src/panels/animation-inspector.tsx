import { isKeyed } from '@playcanvas/supersplat-viewer/settings';
import type {
    Animation,
    GeneratedTrack,
    SceneBounds,
    Track
} from '@playcanvas/supersplat-viewer/settings';

import { frameRate, keyCameraPath, removeTrack, setDuration, setTrackDuration } from '../scene/anim-ops';
import { movedCameras, PATH_NAMES, trackLabel } from '../scene/animation';
import type { Path } from '../scene/edit';
import { setStarted, unseenCamera } from '../scene/events';
import { elementLabel } from '../scene/names';
import type { Scene } from '../scene/ops';
import { Button, NumericInput, PanelSection, PropertyRow, SelectRow, SliderRow, TextRow, ToggleRow } from '../ui-kit';

import { groupLabel } from './timeline-panel';
import { WhenRows } from './when-rows';

type AnimationInspectorProps = {
    scene: Scene;
    /** The animation's index. */
    index: number;
    edit: (path: Path, value: unknown) => void;
    /** A structural edit, or the reason it was refused. */
    apply: (result: Scene | string) => void;
    /** The splats' bounds, which an automatic camera path chooses by; null before they're known. */
    bounds: Readonly<SceneBounds> | null;
};

// a camera path the viewer makes, which follows it as the viewer improves it
const PATHS = (Object.entries(PATH_NAMES) as [GeneratedTrack['generate'], string][]).map(([value, label]) => ({
    value,
    label
}));

const LOOPS: { value: Animation['loopMode']; label: string }[] = [
    { value: 'none', label: 'Play once' },
    { value: 'repeat', label: 'Loop' },
    { value: 'pingpong', label: 'Ping-pong' }
];

const INTERPOLATIONS: { value: Track['interpolation']; label: string }[] = [
    { value: 'spline', label: 'Smooth' },
    { value: 'linear', label: 'Linear' },
    { value: 'step', label: 'Step' }
];

const FRAME_RATES = [24, 25, 30, 48, 50, 60];

/**
 * One animation: its name, length, frame rate and loop, whether the timeline lists it; what plays and stops it ("When…" rows, the scene starting among them); and each track's
 * interpolation, or a camera path's path (rotate, figure 8, or auto, choosing as the viewer does
 * for the scene; it can be turned into keys), loop and length, which follows the animation's while
 * they match. Lengths are
 * in frames at the animation's rate.
 *
 * @param props - The scene, the animation, and what edits do.
 * @returns The inspector.
 */
const AnimationInspector = ({ scene, index, edit, apply, bounds }: AnimationInspectorProps) => {
    const { doc } = scene;
    const animation = doc.animations?.[index];
    if (!animation) return null;
    const ap = (...keys: (string | number)[]) => ['animations', index, ...keys];
    const fps = frameRate(animation);
    const toFrames = (t: number) => Math.round(t * fps);
    const placeholder = `Animation ${index}`;
    const started = doc.start?.animations ?? [];
    const toggleStarted = (on: boolean) => edit(['start'], setStarted(doc, index, on).start);
    // the cameras it moves, one of which the experience must open on for it to be seen from the start
    const moved = movedCameras(doc, animation);
    const startWarning =
        moved.length && !moved.includes(doc.start?.camera ?? -1)
            ? `It moves ${moved.map((c) => elementLabel(doc, 'camera', c)).join(', ')}, none of which is the start camera, so it plays unseen until something makes one live`
            : undefined;

    return (
        <>
            <PanelSection title={animation.name ?? placeholder} icon="play">
                <TextRow
                    label="Name"
                    value={animation.name ?? ''}
                    placeholder={placeholder}
                    // the timeline lists it by name, so one it lists keeps one
                    onChange={(v) => edit(ap('name'), v || (animation.controllable ? placeholder : undefined))}
                />
                <PropertyRow label="Length (frames)">
                    <NumericInput
                        value={toFrames(animation.duration)}
                        min={1}
                        precision={0}
                        step={1}
                        onChange={(v) => apply(setDuration(scene, index, v / fps))}
                    />
                </PropertyRow>
                <SelectRow
                    label="Frame rate"
                    value={String(fps)}
                    options={FRAME_RATES.map((r) => ({ value: String(r), label: `${r} fps` }))}
                    onChange={(v) => edit(ap('frameRate'), Number(v))}
                />
                <SelectRow
                    label="At the end"
                    value={animation.loopMode}
                    options={LOOPS}
                    onChange={(v) => edit(ap('loopMode'), v)}
                />
                <ToggleRow
                    label="Plays at start"
                    title="Plays when the experience starts. One that moves a camera makes that camera the start camera"
                    value={started.includes(index)}
                    adornment={
                        started.includes(index) && startWarning ? (
                            <span className="kit-when-warning" data-tooltip={startWarning} data-tooltip-side="left">
                                !
                            </span>
                        ) : undefined
                    }
                    onChange={toggleStarted}
                />
                <ToggleRow
                    label="In the timeline"
                    title="Listed in the viewer's timeline, where visitors can play, pause and scrub it; it shows first the first listed that plays at start, so drag animations in the Scene Manager to order them. Others run only when started"
                    value={animation.controllable}
                    onChange={(on) => edit(ap('controllable'), on)}
                />
            </PanelSection>
            <PanelSection title="Events" icon="trigger">
                <WhenRows
                    doc={doc}
                    onChange={(next) => apply({ ...scene, doc: next })}
                    title="Plays when"
                    matches={(a) => a.action === 'playAnimation' && a.animation === index}
                    action={{ action: 'playAnimation', animation: index }}
                    also={moved.length ? { action: 'setCamera', camera: moved[0] } : undefined}
                    warning={(when) => {
                        const unseen = unseenCamera(doc, when, index);
                        return unseen === null
                            ? undefined
                            : `It moves ${elementLabel(doc, 'camera', unseen)}, which nothing here makes live, so it plays unseen`;
                    }}
                    empty={started.includes(index) ? 'At start, and when the visitor plays it' : 'Only when the visitor plays it'}
                />
                <WhenRows
                    doc={doc}
                    onChange={(next) => apply({ ...scene, doc: next })}
                    title="Stops when"
                    matches={(a) => a.action === 'stopAnimation' && a.animation === index}
                    action={{ action: 'stopAnimation', animation: index }}
                    empty="When it ends, or the visitor stops it"
                />
            </PanelSection>
            {animation.tracks.map((track, t) => {
                const tp = (...keys: (string | number)[]) => ap('tracks', t, ...keys);
                return (
                    <PanelSection key={t} title={`${groupLabel(doc, track.target)}: ${trackLabel(track)}`}>
                        {!isKeyed(track) && (
                            <SelectRow
                                label="Path"
                                title="The path the viewer makes from where the camera rests, going round once over the track's length: Auto rotates from outside the splats and traces a figure 8 inside, as the viewer does for a scene with no animation"
                                value={track.generate}
                                options={PATHS}
                                onChange={(v) => edit(tp('generate'), v)}
                            />
                        )}
                        {isKeyed(track) && (
                            <SelectRow
                                label="Interpolation"
                                value={track.interpolation}
                                options={INTERPOLATIONS}
                                onChange={(v) => edit(tp('interpolation'), v)}
                            />
                        )}
                        {isKeyed(track) && track.interpolation === 'spline' && (
                            <SliderRow
                                label="Smoothness"
                                value={track.smoothness ?? 1}
                                min={0}
                                max={1}
                                step={0.01}
                                onChange={(v) => edit(tp('smoothness'), v)}
                            />
                        )}
                        <SelectRow
                            label="At the end"
                            value={track.loopMode}
                            options={LOOPS}
                            onChange={(v) => edit(tp('loopMode'), v)}
                        />
                        <PropertyRow
                            label="Length (frames)"
                            title="As long as its animation, a track follows the animation's length when that changes; a length of its own sets it apart"
                        >
                            <NumericInput
                                value={toFrames(track.duration)}
                                min={1}
                                precision={0}
                                step={1}
                                onChange={(v) => apply(setTrackDuration(scene, index, t, v / fps))}
                            />
                        </PropertyRow>
                        {!isKeyed(track) && (
                            <PropertyRow
                                label="Keys"
                                title="The viewer makes the path, and keeps improving how; turn it into keys to edit it, as it is now"
                            >
                                <Button small onClick={() => apply(keyCameraPath(scene, index, t, bounds))}>
                                    Turn into keys
                                </Button>
                            </PropertyRow>
                        )}
                        {!isKeyed(track) && (
                            <PropertyRow label="Track" title="Takes the camera path out of the animation">
                                <Button small onClick={() => apply(removeTrack(scene, index, t))}>
                                    Remove track
                                </Button>
                            </PropertyRow>
                        )}
                    </PanelSection>
                );
            })}
        </>
    );
};

export { AnimationInspector };
