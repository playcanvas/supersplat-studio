import { getViewPose } from '@playcanvas/supersplat-viewer/authoring';
import type { CameraConstraints, CameraMode, ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { Crosshair, Eye, Lock, Trash2, Video } from 'lucide-react';

import type { Path } from '../scene/edit';
import { Button } from '../ui/button';
import { NumberField, Row, Section, Select, Slider, TextField, Toggle, Vec3Field } from '../ui/fields';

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
    viewer: ViewerHandle | null;
    /** Moves the view to look through the camera. */
    onGoTo: () => void;
    onDelete: () => void;
};

/** One camera: its pose (which can be taken from the view), whether it is the start camera, and its constraints. */
const CameraInspector = ({ doc, index, edit, viewer, onGoTo, onDelete }: CameraInspectorProps) => {
    const camera = doc.elements?.camera?.[index];
    if (!camera) return null;
    const loaded = !!viewer?.state.loaded;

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
            <Section title={camera.name ?? `Camera ${index}`} icon={<Video />}>
                <TextField
                    label="Name"
                    value={camera.name ?? ''}
                    placeholder={`Camera ${index}`}
                    onChange={(v) => edit(cp('name'), v || undefined)}
                />
                <Vec3Field label="Position" value={camera.position} onChange={(v) => edit(cp('position'), v)} />
                <Vec3Field label="Look at" value={camera.lookAt} onChange={(v) => edit(cp('lookAt'), v)} />
                <Slider
                    label="FOV"
                    value={camera.fov}
                    min={10}
                    max={120}
                    step={1}
                    onChange={(v) => edit(cp('fov'), v)}
                />
                <Row label="">
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={!loaded}
                        title="Set the position, look-at point and fov from the current view"
                        onClick={() => {
                            if (!viewer) return;
                            // one edit, so one undo step
                            const pose = getViewPose(viewer, camera.node);
                            edit(cp(), { ...camera, ...pose, fov: Math.round(pose.fov * 100) / 100 });
                        }}
                    >
                        <Crosshair />
                        Set from view
                    </Button>
                    <Button size="sm" variant="outline" disabled={!loaded} onClick={onGoTo}>
                        <Eye />
                        Go to camera
                    </Button>
                </Row>
                <Toggle
                    label="Start camera"
                    value={doc.start?.camera === index}
                    onChange={(on) => {
                        if (on) edit(['start', 'camera'], index);
                    }}
                />
                <Row label="">
                    <Button size="sm" variant="outline" className="text-destructive" onClick={onDelete}>
                        <Trash2 />
                        Delete camera
                    </Button>
                </Row>
            </Section>

            <Section title="Constraints" icon={<Lock />}>
                {MODES.map((mode) => (
                    <Toggle
                        key={mode}
                        label={`Offer ${mode}`}
                        value={(constraints.modes ?? MODES).includes(mode)}
                        onChange={(on) => toggleMode(mode, on)}
                    />
                ))}
                <Select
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
                            <Toggle
                                label={`Limit orbit ${key}`}
                                value={!!range}
                                onChange={(on) =>
                                    edit(cp('constraints', 'orbit', key), on ? DEFAULT_RANGES[key] : undefined)
                                }
                            />
                            {range && (
                                <Row label={RANGE_LABELS[key]}>
                                    <NumberField
                                        label={`${key} min`}
                                        value={range[0]}
                                        step={key === 'distance' ? 0.1 : 1}
                                        onChange={(v) =>
                                            edit(cp('constraints', 'orbit', key), [v, Math.max(v, range[1])])
                                        }
                                    />
                                    <NumberField
                                        label={`${key} max`}
                                        value={range[1]}
                                        step={key === 'distance' ? 0.1 : 1}
                                        onChange={(v) =>
                                            edit(cp('constraints', 'orbit', key), [Math.min(v, range[0]), v])
                                        }
                                    />
                                </Row>
                            )}
                        </div>
                    );
                })}
                <Toggle
                    label="Allow pan"
                    value={orbit.pan ?? true}
                    onChange={(v) => edit(cp('constraints', 'orbit', 'pan'), v)}
                />
            </Section>
        </>
    );
};

export { CameraInspector };
