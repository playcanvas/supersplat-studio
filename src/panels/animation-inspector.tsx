import { isKeyed } from '@playcanvas/supersplat-viewer/settings';
import type {
    Animation,
    GeneratedTrack,
    SceneBounds,
    Track
} from '@playcanvas/supersplat-viewer/settings';

import { frameRate, keyCameraPath, setDuration, setTrackDuration } from '../scene/anim-ops';
import { movedCameras, PATH_NAMES, trackLabel } from '../scene/animation';
import type { Path } from '../scene/edit';
import { unseenCamera } from '../scene/events';
import { elementLabel } from '../scene/names';
import type { Scene } from '../scene/ops';
import { Button, NumericInput, PanelSection, PropertyRow, SelectRow, SliderRow, TextRow } from '../ui-kit';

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
 * One animation: its name, length, frame rate and loop, and what plays and stops it ("When…"
 * rows). Whether it plays at start and is in the visitor's timeline are the Start panel's; its
 * tracks are the timeline's rows, each shown by TrackInspector. Lengths are in frames at the
 * animation's rate.
 *
 * @param props - The scene, the animation, and what edits do.
 * @returns The inspector.
 */
const AnimationInspector = ({ scene, index, edit, apply }: AnimationInspectorProps) => {
    const { doc } = scene;
    const animation = doc.animations?.[index];
    if (!animation) return null;
    const ap = (...keys: (string | number)[]) => ['animations', index, ...keys];
    const fps = frameRate(animation);
    const toFrames = (t: number) => Math.round(t * fps);
    const placeholder = `Animation ${index}`;
    const started = doc.start?.animations ?? [];
    // the cameras it moves, one of which must be live for it to be seen
    const moved = movedCameras(doc, animation);

    return (
        <>
            <PanelSection title={animation.name ?? placeholder} icon="play">
                <TextRow
                    label="Name"
                    value={animation.name ?? ''}
                    placeholder={placeholder}
                    // the visitor's timeline lists it by name, so one it lists keeps one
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
        </>
    );
};

type TrackInspectorProps = AnimationInspectorProps & {
    /** The track's index in the animation. */
    track: number;
};

/**
 * One track: its interpolation, or a camera path's path (rotate, figure 8, or auto, choosing as
 * the viewer does for the scene; it can be turned into keys), its loop and its length, which
 * follows the animation's while they match. Delete, or its row's menu, removes it.
 *
 * @param props - The scene, the animation, the track, and what edits do.
 * @returns The inspector.
 */
const TrackInspector = ({ scene, index, track: t, edit, apply, bounds }: TrackInspectorProps) => {
    const { doc } = scene;
    const animation = doc.animations?.[index];
    const track = animation?.tracks[t];
    if (!animation || !track) return null;
    const tp = (...keys: (string | number)[]) => ['animations', index, 'tracks', t, ...keys];
    const fps = frameRate(animation);
    return (
        <PanelSection title={`${groupLabel(doc, track.target)}: ${trackLabel(track)}`} icon="play">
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
            <SelectRow label="At the end" value={track.loopMode} options={LOOPS} onChange={(v) => edit(tp('loopMode'), v)} />
            <PropertyRow
                label="Length (frames)"
                title="As long as its animation, a track follows the animation's length when that changes; a length of its own sets it apart"
            >
                <NumericInput
                    value={Math.round(track.duration * fps)}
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
        </PanelSection>
    );
};

export { AnimationInspector, TrackInspector };
