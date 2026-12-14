import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import type { CameraConstraints, CameraMode, ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import type { ReactNode } from 'react';

import type { Keying } from '../app/use-keying';
import { cameraPose, poseSpace, withCameraPose } from '../scene/camera-pose';
import type { Path } from '../scene/edit';
import { lookName } from '../scene/looks';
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
    ToggleRow,
    useTimeValue
} from '../ui-kit';

import { keyMenu, ValueSliderRow } from './value-events';
import { WhenRows } from './when-rows';

type Edit = (path: Path, value: unknown) => void;

const MODES: CameraMode[] = ['orbit', 'fly', 'walk'];

type RangeKey = 'pitch' | 'yaw' | 'distance';

// The range a limit starts at when it is switched on: the whole of what the viewer allows
const DEFAULT_RANGES: Record<RangeKey, [number, number]> = {
    pitch: [-90, 90],
    yaw: [-180, 180],
    distance: [0.5, 50]
};

const RANGE_LABELS: Record<RangeKey, string> = {
    pitch: 'Pitch (°)',
    yaw: 'Yaw (°)',
    distance: 'Distance'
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
    /** The document with its "When…" rows changed, as one edit. */
    onChange: (doc: ExperienceSettingsV3) => void;
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

/**
 * One camera: its fov, focus distance and look (its node, above, places it; the pose can be taken
 * from the view), whether it is the start camera, and its constraints. While the timeline previews an
 * animation, the fov has a key diamond keying the pose (its node's place and its fov), and a pose
 * the animation moves shows (and edits) the animation's pose at the playhead: keyed with auto-key
 * on, otherwise changed until it's keyed or reverted. Its fade (which events can change) is its
 * own, or the animation's at the playhead while previewing, keyed as it changes.
 */
const CameraInspector = ({ doc, index, edit, keying, viewer, onGoTo, onChange, actions }: CameraInspectorProps) => {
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
    const constraints: CameraConstraints = camera.constraints ?? {};
    const orbit = constraints.orbit ?? {};

    // modes and mode go together: the mode is one of the modes
    const setModes = (modes: CameraMode[] | undefined) => {
        if (!modes || modes.length === 0) {
            const next = { ...constraints };
            delete next.modes;
            edit(cp('constraints'), next);
            return;
        }
        const mode = constraints.mode && modes.includes(constraints.mode) ? constraints.mode : modes[0];
        edit(cp('constraints'), { ...constraints, modes, mode });
    };
    const toggleMode = (mode: CameraMode, on: boolean) => {
        const current = constraints.modes ?? MODES;
        setModes(MODES.filter((m) => (m === mode ? on : current.includes(m))));
    };

    return (
        <>
            {/* headed by what it is; its node's header names it */}
            <PanelSection title="Camera" icon="camera-panel" actions={actions}>
                <TextRow
                    label="Name"
                    value={camera.name ?? ''}
                    placeholder={`Camera ${index}`}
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
                                title={
                                    fovState === 'keyed' ? 'Keyed here: click to remove the key' : 'Key the pose here'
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
                <PropertyRow
                    label="Focus"
                    title="How far ahead the point it orbits is, in its node's units: the frustum's dot"
                >
                    <NumericInput
                        value={camera.focus}
                        min={0.01}
                        precision={2}
                        step={0.1}
                        onChange={(v) => edit(cp('focus'), v)}
                    />
                </PropertyRow>
                {doc.looks.length > 1 && (
                    <SelectRow
                        label="Look"
                        title="Its tone mapping and post effects, which the scene's Look tab edits"
                        value={String(camera.look ?? 0)}
                        options={doc.looks.map((_, i) => ({ value: String(i), label: lookName(doc, i) }))}
                        onChange={(v) => edit(cp('look'), Number(v) || undefined)}
                    />
                )}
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
                <ToggleRow
                    label="Start camera"
                    value={doc.start?.camera === index}
                    onChange={(on) => {
                        if (on) edit(['start', 'camera'], index);
                    }}
                />
            </PanelSection>

            <PanelSection title="Events" icon="trigger">
                <WhenRows
                    doc={doc}
                    onChange={onChange}
                    title="Becomes current when"
                    matches={(a) => a.action === 'setCamera' && a.camera === index}
                    action={{ action: 'setCamera', camera: index }}
                    empty={doc.start?.camera === index ? 'It is current from the start' : 'Not yet'}
                />
            </PanelSection>

            <PanelSection title="Constraints" icon="select-lock">
                {MODES.map((mode) => (
                    <ToggleRow
                        key={mode}
                        label={`Offer ${mode}`}
                        value={(constraints.modes ?? MODES).includes(mode)}
                        onChange={(on) => toggleMode(mode, on)}
                    />
                ))}
                <SelectRow
                    label="Starting mode"
                    value={constraints.mode ?? ''}
                    options={[
                        ...(constraints.modes ? [] : [{ value: '' as const, label: 'Keep the active mode' }]),
                        ...(constraints.modes ?? MODES).map((m) => ({ value: m, label: m }))
                    ]}
                    onChange={(v) => {
                        const next = { ...constraints };
                        if (v) next.mode = v as CameraMode;
                        else delete next.mode;
                        edit(cp('constraints'), next);
                    }}
                />
                {(Object.keys(DEFAULT_RANGES) as RangeKey[]).map((key) => {
                    const range = orbit[key];
                    return (
                        <div key={key}>
                            <ToggleRow
                                label={`Limit orbit ${key}`}
                                value={!!range}
                                onChange={(on) =>
                                    edit(cp('constraints', 'orbit', key), on ? DEFAULT_RANGES[key] : undefined)
                                }
                            />
                            {range && (
                                <PropertyRow label={RANGE_LABELS[key]}>
                                    <NumericInput
                                        label={`${key} min`}
                                        value={range[0]}
                                        step={key === 'distance' ? 0.1 : 1}
                                        onChange={(v) =>
                                            edit(cp('constraints', 'orbit', key), [v, Math.max(v, range[1])])
                                        }
                                    />
                                    <NumericInput
                                        label={`${key} max`}
                                        value={range[1]}
                                        step={key === 'distance' ? 0.1 : 1}
                                        onChange={(v) =>
                                            edit(cp('constraints', 'orbit', key), [Math.min(v, range[0]), v])
                                        }
                                    />
                                </PropertyRow>
                            )}
                        </div>
                    );
                })}
                <ToggleRow
                    label="Allow pan"
                    value={orbit.pan ?? true}
                    onChange={(v) => edit(cp('constraints', 'orbit', 'pan'), v)}
                />
            </PanelSection>
        </>
    );
};

export { CameraInspector };
