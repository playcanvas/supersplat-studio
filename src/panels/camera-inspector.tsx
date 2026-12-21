import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import { isLocked } from '@playcanvas/supersplat-viewer/settings';
import type {
    CameraControls,
    CameraMode,
    ExperienceSettingsV3,
    Transition
} from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { Fragment } from 'react';
import type { ReactNode } from 'react';

import type { Keying } from '../app/use-keying';
import { movesCamera } from '../scene/animation';
import { cameraPose, poseSpace, withCameraPose } from '../scene/camera-pose';
import type { Path } from '../scene/edit';
import { lookName } from '../scene/looks';
import { elementLabel } from '../scene/names';
import {
    ActionRow,
    Button,
    KeyButton,
    NumericInput,
    PanelSection,
    PropertyRow,
    SelectRow,
    SliderRow,
    TextRow,
    Toggle,
    ToggleRow,
    useTimeValue
} from '../ui-kit';

import { keyMenu, ValueSliderRow } from './value-events';
import { WhenRows } from './when-rows';

type Edit = (path: Path, value: unknown) => void;

const MODES: CameraMode[] = ['orbit', 'fly', 'walk'];

type RangeKey = 'pitch' | 'yaw' | 'distance';

// The range a limit starts at when it is switched on: a look around the view, not far from it
const DEFAULT_RANGES: Record<RangeKey, [number, number]> = {
    pitch: [-30, 30],
    yaw: [-45, 45],
    distance: [0.5, 2]
};

const RANGE_LABELS: Record<RangeKey, string> = {
    pitch: 'Pitch (°)',
    yaw: 'Yaw (°)',
    distance: 'Distance (×)'
};

// each about the view the camera arrives at: its own, or an annotation's
const RANGE_TITLES: Record<RangeKey, string> = {
    pitch: 'How far below and above the view the visitor can orbit, in degrees: its own view, or an annotation’s',
    yaw: 'How far either side of the view the visitor can orbit, in degrees: its own view, or an annotation’s',
    distance: 'How near and far the visitor can go, as factors of the view’s distance from the point it orbits: 0.5 to 2 is half to double'
};

const MODE_LABELS: Record<CameraMode, string> = { orbit: 'Orbit', fly: 'Fly', walk: 'Walk' };


type Arrival = 'cut' | 'auto' | 'blend' | 'fade';

const ARRIVALS: { value: Arrival; label: string }[] = [
    { value: 'cut', label: 'Cut' },
    { value: 'auto', label: 'Blend, by distance' },
    { value: 'blend', label: 'Blend' },
    { value: 'fade', label: 'Fade' }
];

const arrivalOf = (transition: Transition | undefined): Arrival => {
    if (!transition) return 'cut';
    if (transition.type === 'fade') return 'fade';
    if (transition.duration === undefined) return 'auto';
    return transition.duration === 0 ? 'cut' : 'blend';
};

type CameraInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The camera's index in `elements.camera`. */
    index: number;
    edit: Edit;
    /** Keying while the timeline previews an animation: its pose is the animation's then. */
    keying: Keying;
    viewer: ViewerHandle | null;
    /** Moves the view to look through the camera. */
    onGoTo: () => void;
    /** Gives the camera a copy of its look, and opens it to edit. */
    onNewLook: () => void;
    /** Makes the visitor move it, or locks it, fixing what else that needs. */
    onSetUserControlled: (on: boolean) => void;
    /** The document with its "When…" rows changed, as one edit. */
    onChange: (doc: ExperienceSettingsV3) => void;
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

/**
 * One camera: its fov, focus distance and look (its node, above, places it; the pose can be taken
 * from the view), how the view arrives at it, whether the viewer's
 * picker lists it, and its controls: the modes the visitor may use, with orbit's limits and bounds,
 * or locked, handing the view to a takeover camera. While the timeline previews an
 * animation, the fov has a key diamond keying the pose (its node's place and its fov), and a pose
 * the animation moves shows (and edits) the animation's pose at the playhead: keyed with auto-key
 * on, otherwise changed until it's keyed or reverted. Its fade (which events can change) is its
 * own, or the animation's at the playhead while previewing, keyed as it changes.
 */
const CameraInspector = ({
    doc,
    index,
    edit,
    keying,
    viewer,
    onGoTo,
    onNewLook,
    onSetUserControlled,
    onChange,
    actions
}: CameraInspectorProps) => {
    const now = useTimeValue(keying.time);
    const camera = doc.elements?.camera?.[index];
    if (!camera) return null;
    const loaded = !!viewer?.state.loaded;
    const shown = keying.shownPose(index, now);
    const pose = shown ?? cameraPose(doc, index)!;
    const changed = keying.pending?.kind === 'camera' && keying.pending.index === index;
    // the fov's edit: the animation's while it moves the camera, otherwise the camera's own
    const setFov = (fov: number) => {
        if (shown) keying.editPose(index, { ...pose, fov });
        else edit(cp('fov'), fov);
    };
    const fovState = keying.animation ? keying.keyState({ kind: 'camera', index }, 'fov', now) : 'none';

    const fade = keying.shownFade(index, now);
    const fadeState = keying.animation ? keying.keyState({ kind: 'camera', index }, 'fade', now) : 'none';

    const cp = (...keys: (string | number)[]) => ['elements', 'camera', index, ...keys];
    const cameras = doc.elements?.camera ?? [];
    const volumes = doc.elements?.volume ?? [];
    const controls: CameraControls = camera.controls ?? {};
    const orbit = controls.orbit ?? {};
    const locked = isLocked(camera);
    const offered = controls.modes ?? MODES;
    const setControls = (next: CameraControls) => edit(cp('controls'), Object.keys(next).length ? next : undefined);

    // an animation moving it keeps it locked; a camera handing the view to it keeps it free
    const animated = (doc.animations ?? []).some((a) => a.tracks.some((t) => movesCamera(doc, t, camera.node)));
    const handedTo = cameras.some((c) => c.controls?.takeover === index);
    const cameraLabel = (i: number) => elementLabel(doc, 'camera', i);
    const takeovers = cameras.flatMap((c, i) => (i !== index && !isLocked(c) ? [i] : []));
    // modes and mode go together: the mode is one of the modes, and one mode stays offered
    const toggleMode = (mode: CameraMode, on: boolean) => {
        const modes = MODES.filter((m) => (m === mode ? on : offered.includes(m)));
        if (modes.length === 0) return;
        const next: CameraControls = { ...controls, modes };
        next.mode = controls.mode && modes.includes(controls.mode) ? controls.mode : modes[0];
        if (!modes.includes('orbit')) delete next.orbit;
        setControls(next);
    };

    const arrival = arrivalOf(camera.transition);
    const setArrival = (value: Arrival) => {
        const duration = camera.transition?.duration || 1;
        const next: Record<Arrival, Transition | undefined> = {
            cut: undefined,
            auto: { type: 'blend' },
            blend: { type: 'blend', duration },
            fade: { type: 'fade', duration }
        };
        edit(cp('transition'), next[value]);
    };

    return (
        <>
            {/* headed by what it is; its node's header names it */}
            <PanelSection title="Camera" icon="camera-panel" actions={actions}>
                <TextRow
                    label="Name"
                    value={camera.name ?? ''}
                    placeholder={elementLabel(doc, 'camera', index, false)}
                    onChange={(v) => edit(cp('name'), v || undefined)}
                />
                <SliderRow
                    label="FOV"
                    value={pose.fov}
                    min={10}
                    max={120}
                    step={1}
                    adornment={
                        keying.animation ? (
                            <KeyButton
                                state={fovState}
                                label="Key pose"
                                disabled={!locked}
                                title={
                                    !locked
                                        ? 'User controlled, so not animated: turn off User controlled under Controls to key it'
                                        : fovState === 'keyed'
                                          ? 'Keyed here: click to remove the key'
                                          : 'Key the pose here'
                                }
                                onClick={() =>
                                    fovState === 'keyed'
                                        ? keying.unkeyAt({ kind: 'camera', index })
                                        : keying.keyCamera(index, pose)
                                }
                            />
                        ) : undefined
                    }
                    menu={
                        keying.animation
                            ? keyMenu(
                                  fovState === 'keyed',
                                  () => keying.keyCamera(index, pose),
                                  () => keying.unkeyAt({ kind: 'camera', index })
                              )
                            : undefined
                    }
                    onChange={setFov}
                />
                {camera.focus !== undefined && (
                    <PropertyRow
                        label="Focus"
                        title="How far ahead the point it looks at and orbits is, in its node's units: the far end of its frustum in the view, which you can drag. A node it looks at is its focus point instead"
                    >
                        <NumericInput
                            value={camera.focus}
                            min={0.01}
                            precision={2}
                            step={0.1}
                            onChange={(v) => edit(cp('focus'), v)}
                        />
                    </PropertyRow>
                )}
                <SelectRow
                    label="Look"
                    title="Its tone mapping and post effects, which the scene's Look tab edits. New look… copies this one for this camera, to change it"
                    value={String(camera.look ?? 0)}
                    options={[
                        ...doc.looks.map((_, i) => ({ value: String(i), label: lookName(doc, i) })),
                        { value: 'new', label: 'New look…' }
                    ]}
                    onChange={(v) => (v === 'new' ? onNewLook() : edit(cp('look'), Number(v) || undefined))}
                />
                <ValueSliderRow
                    target={{ camera: index }}
                    name="fade"
                    menu={
                        keying.animation
                            ? keyMenu(
                                  fadeState === 'keyed',
                                  () => keying.keyFade(index, fade),
                                  () => keying.unkeyAt({ kind: 'camera', index }, true)
                              )
                            : undefined
                    }
                    label="Fade"
                    title={
                        keying.animation
                            ? 'How black the view through this camera is, 0 clear to 1 black: a change keys it at the playhead'
                            : 'How black the view through this camera is, 0 clear to 1 black. Events and animations can change it.'
                    }
                    value={fade}
                    min={0}
                    max={1}
                    step={0.01}
                    adornment={
                        keying.animation ? (
                            <KeyButton
                                state={fadeState}
                                label="Key fade"
                                title={
                                    fadeState === 'keyed' ? 'Keyed here: click to remove the key' : 'Key the fade here'
                                }
                                onClick={() =>
                                    fadeState === 'keyed'
                                        ? keying.unkeyAt({ kind: 'camera', index }, true)
                                        : keying.keyFade(index, fade)
                                }
                            />
                        ) : undefined
                    }
                    onChange={(v) => (keying.animation ? keying.keyFade(index, v) : edit(cp('fade'), v || undefined))}
                />
                {changed && (
                    <ActionRow>
                        <Button icon="key-add" onClick={() => keying.keyCamera(index, pose)}>
                            Key
                        </Button>
                        <Button icon="reset" onClick={keying.revert}>
                            Revert
                        </Button>
                    </ActionRow>
                )}
                <ActionRow>
                    <Button
                        icon="crosshair"
                        disabled={!loaded}
                        title="Move the camera's node to the current view, and take its fov and focus point"
                        onClick={() => {
                            if (!viewer) return;
                            // one edit, so one undo step; the animation's pose while it moves the camera
                            const space = poseSpace(doc, index);
                            const view = getViewPose(viewer, space >= 0 ? space : undefined);
                            const next = { ...view, fov: Math.round(view.fov * 100) / 100 };
                            if (shown) keying.editPose(index, next);
                            else onChange(withCameraPose(doc, index, next));
                        }}
                    >
                        Set from view
                    </Button>
                    <Button icon="shown" disabled={!loaded} onClick={onGoTo}>
                        Go to camera
                    </Button>
                </ActionRow>
                <SelectRow
                    label="Arrive by"
                    title="How the view gets here when this camera becomes live: a cut, a blend (by distance takes longer for a longer move), or a fade through black"
                    value={arrival}
                    options={ARRIVALS}
                    onChange={setArrival}
                />
                {(arrival === 'blend' || arrival === 'fade') && (
                    <PropertyRow label="Duration (s)">
                        <NumericInput
                            value={camera.transition?.duration ?? 1}
                            min={0.05}
                            precision={2}
                            step={0.1}
                            onChange={(v) => edit(cp('transition', 'duration'), v)}
                        />
                    </PropertyRow>
                )}
                <ToggleRow
                    label="Listed in the viewer"
                    title="Offered by name in the viewer's camera picker"
                    value={!!camera.listed}
                    onChange={(on) => {
                        // a listed camera shows by its name, its node's unless it has one; with
                        // neither it gets one
                        const next = cameras.slice();
                        next[index] = { ...camera, listed: on };
                        if (!on) delete next[index].listed;
                        else if (!camera.name && !doc.nodes[camera.node]?.name) next[index].name = `Camera ${index}`;
                        onChange({ ...doc, elements: { ...doc.elements, camera: next } });
                    }}
                />
            </PanelSection>

            <PanelSection title="Events" icon="trigger">
                <WhenRows
                    doc={doc}
                    onChange={onChange}
                    title="Becomes live when"
                    matches={(a) => a.action === 'setCamera' && a.camera === index}
                    action={{ action: 'setCamera', camera: index }}
                    empty={doc.start?.camera === index ? 'It is live from the start' : 'Not yet'}
                />
            </PanelSection>

            <PanelSection title="Controls" icon="select-lock">
                <ToggleRow
                    label="User controlled"
                    title={
                        locked
                            ? `The visitor moves it, in the modes it offers. It can't be animated, so turning this on removes the tracks moving it${animated ? ', as some do now' : ''}`
                            : `Off, the visitor can't move it: animations move it, and input hands the view to another camera${handedTo ? '. Cameras handing over to this one then ignore input until given another' : ''}`
                    }
                    value={!locked}
                    onChange={onSetUserControlled}
                />
                {locked ? (
                    <SelectRow
                        label="Hands over to"
                        title="The camera the visitor's input hands the view to, from where the view is; none ignores input"
                        value={controls.takeover === undefined ? '' : String(controls.takeover)}
                        options={[
                            { value: '', label: 'None: input is ignored' },
                            ...takeovers.map((i) => ({ value: String(i), label: cameraLabel(i) }))
                        ]}
                        onChange={(v) => setControls(v ? { modes: [], takeover: Number(v) } : { modes: [] })}
                    />
                ) : (
                    <>
                        <SelectRow
                            label="Starting mode"
                            value={controls.mode ?? ''}
                            options={[
                                ...(controls.modes ? [] : [{ value: '' as const, label: 'Automatic' }]),
                                ...offered.map((m) => ({ value: m, label: m }))
                            ]}
                            onChange={(v) => {
                                const next = { ...controls };
                                if (v) next.mode = v as CameraMode;
                                else delete next.mode;
                                setControls(next);
                            }}
                        />
                        {/* each mode offered, its own settings under it */}
                        {MODES.map((mode) => (
                            <Fragment key={mode}>
                                <ToggleRow
                                    label={MODE_LABELS[mode]}
                                    title={`Offered to the visitor; one mode always is`}
                                    value={offered.includes(mode)}
                                    disabled={offered.length === 1 && offered[0] === mode}
                                    onChange={(on) => toggleMode(mode, on)}
                                />
                                {mode === 'orbit' && offered.includes('orbit') && (
                                    <div className="mode-settings">
                                        {(Object.keys(DEFAULT_RANGES) as RangeKey[]).map((key) => {
                                            const range = orbit[key];
                                            return (
                                                <PropertyRow key={key} label={RANGE_LABELS[key]} title={RANGE_TITLES[key]}>
                                                    <Toggle
                                                        label={`Limit orbit ${key}`}
                                                        value={!!range}
                                                        onChange={(on) =>
                                                            edit(cp('controls', 'orbit', key), on ? DEFAULT_RANGES[key] : undefined)
                                                        }
                                                    />
                                                    {range && (
                                                        <>
                                                            <NumericInput
                                                                label={`${key} min`}
                                                                value={range[0]}
                                                                step={key === 'distance' ? 0.1 : 1}
                                                                onChange={(v) =>
                                                                    edit(cp('controls', 'orbit', key), [v, Math.max(v, range[1])])
                                                                }
                                                            />
                                                            <NumericInput
                                                                label={`${key} max`}
                                                                value={range[1]}
                                                                step={key === 'distance' ? 0.1 : 1}
                                                                onChange={(v) =>
                                                                    edit(cp('controls', 'orbit', key), [Math.min(v, range[0]), v])
                                                                }
                                                            />
                                                        </>
                                                    )}
                                                </PropertyRow>
                                            );
                                        })}
                                        <ToggleRow
                                            label="Pan"
                                            title="Whether the visitor can move the point it orbits"
                                            value={orbit.pan ?? true}
                                            onChange={(v) => edit(cp('controls', 'orbit', 'pan'), v)}
                                        />
                                    </div>
                                )}
                            </Fragment>
                        ))}
                        <SelectRow
                            label="Bounds"
                            title="A volume keeping the visitor in: orbit's focus point, or the camera in fly and walk"
                            value={controls.bounds === undefined ? '' : String(controls.bounds)}
                            options={[
                                { value: '', label: 'None' },
                                ...volumes.map((v, i) => ({
                                    value: String(i),
                                    label: elementLabel(doc, 'volume', i)
                                }))
                            ]}
                            onChange={(v) => {
                                const next = { ...controls };
                                if (v) next.bounds = Number(v);
                                else delete next.bounds;
                                setControls(next);
                            }}
                        />
                    </>
                )}
            </PanelSection>
        </>
    );
};

export { CameraInspector };
