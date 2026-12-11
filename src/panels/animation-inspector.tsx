import type { Animation, ExperienceSettingsV3, Track } from '@playcanvas/supersplat-viewer/settings';

import { frameRate, setDuration, setTrackDuration } from '../scene/anim-ops';
import { trackLabel } from '../scene/animation';
import type { Path } from '../scene/edit';
import { takesCamera } from '../scene/events';
import type { Scene } from '../scene/ops';
import {
    ActionRow,
    Button,
    NumericInput,
    PanelSection,
    PropertyRow,
    SelectRow,
    SliderRow,
    TextRow,
    ToggleRow
} from '../ui-kit';

import { groupLabel } from './timeline-panel';
import { WhenRows } from './when-rows';

type AnimationInspectorProps = {
    scene: Scene;
    /** The animation's index. */
    index: number;
    edit: (path: Path, value: unknown) => void;
    /** A structural edit, or the reason it was refused. */
    apply: (result: Scene | string) => void;
    /** Edits made together, as one undo step. */
    group: (run: () => void) => void;
    onDuplicate: () => void;
    onDelete: () => void;
};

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
 * One animation: its name, length, frame rate and loop, whether the timeline lists it or shows it
 * first; what plays and stops it ("When…" rows, the scene starting among them); and each track's
 * interpolation, loop and length, which follows the animation's while they match. Lengths are in
 * frames at the animation's rate.
 *
 * @param props - The scene, the animation, and what edits do.
 * @returns The inspector.
 */
const AnimationInspector = ({ scene, index, edit, apply, group, onDuplicate, onDelete }: AnimationInspectorProps) => {
    const { doc } = scene;
    const animation = doc.animations?.[index];
    if (!animation) return null;
    const ap = (...keys: (string | number)[]) => ['animations', index, ...keys];
    const fps = frameRate(animation);
    const toFrames = (t: number) => Math.round(t * fps);
    const placeholder = `Animation ${index}`;
    const started = doc.start?.animations ?? [];
    const first = doc.start?.timeline === index;

    const setStart = (start: ExperienceSettingsV3['start']) => edit(['start'], start);
    const toggleStarted = (on: boolean) => {
        const list = on ? [...started, index] : started.filter((i) => i !== index);
        const next = { ...doc.start };
        if (list.length) next.animations = list;
        else delete next.animations;
        setStart(next);
    };
    const toggleFirst = (on: boolean) => {
        const next = { ...doc.start };
        if (on) next.timeline = index;
        else delete next.timeline;
        setStart(next);
    };
    // out of the timeline, it can't be the one it shows first
    const toggleControllable = (on: boolean) =>
        group(() => {
            edit(ap('controllable'), on);
            if (!on && first) toggleFirst(false);
        });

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
                    label="In the timeline"
                    title="Listed in the viewer's timeline, where visitors can play, pause and scrub it. Others run only when started"
                    value={animation.controllable}
                    onChange={toggleControllable}
                />
                <ToggleRow
                    label="Shown first"
                    title="The animation the viewer's timeline shows when the experience starts"
                    value={first}
                    disabled={!animation.controllable}
                    onChange={toggleFirst}
                />
                <ActionRow>
                    <Button icon="copy" onClick={onDuplicate}>
                        Duplicate
                    </Button>
                    <Button icon="delete" variant="destructive" onClick={onDelete}>
                        Delete animation
                    </Button>
                </ActionRow>
            </PanelSection>
            <PanelSection title="Events" icon="trigger">
                <WhenRows
                    doc={doc}
                    onChange={(next) => apply({ ...scene, doc: next })}
                    title="Plays when"
                    matches={(a) => a.action === 'playAnimation' && a.animation === index}
                    action={{ action: 'playAnimation', animation: index }}
                    warning={(when) =>
                        takesCamera(doc, when, index)
                            ? 'It moves the camera, so this takes the camera from the visitor'
                            : undefined
                    }
                    start={{ on: started.includes(index), set: toggleStarted }}
                    empty="Only when the visitor plays it"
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
                        <SelectRow
                            label="Interpolation"
                            value={track.interpolation}
                            options={INTERPOLATIONS}
                            onChange={(v) => edit(tp('interpolation'), v)}
                        />
                        {track.interpolation === 'spline' && (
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
                    </PanelSection>
                );
            })}
        </>
    );
};

export { AnimationInspector };
