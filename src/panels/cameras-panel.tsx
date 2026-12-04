import type { CameraConstraints, CameraMode, ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ViewerHandle } from '@playcanvas/supersplat-viewer/viewer';
import { useState } from 'react';

import type { Path } from '../scene/edit';
import { NumberField, Row, Section, Select, Slider, Toggle, Vec3Field } from '../ui/fields';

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

type CamerasPanelProps = {
    doc: ExperienceSettingsV3;
    edit: Edit;
    viewer: ViewerHandle | null;
};

const CamerasPanel = ({ doc, edit, viewer }: CamerasPanelProps) => {
    const cameras = doc.elements?.camera ?? [];
    const [selected, setSelected] = useState(0);
    const index = Math.min(selected, cameras.length - 1);
    const camera = cameras[index];

    if (!camera) {
        return <p className="empty">This scene has no cameras.</p>;
    }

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
            <Section title="Cameras">
                <div className="list">
                    {cameras.map((c, i) => (
                        <button
                            key={i}
                            type="button"
                            className={i === index ? 'list-item selected' : 'list-item'}
                            onClick={() => setSelected(i)}
                        >
                            {c.name ?? `Camera ${i}`}
                            {doc.start?.camera === i && <span className="badge">start</span>}
                        </button>
                    ))}
                </div>
                <Select
                    label="Start camera"
                    value={String(doc.start?.camera ?? 0)}
                    options={cameras.map((c, i) => ({ value: String(i), label: c.name ?? `Camera ${i}` }))}
                    onChange={(v) => edit(['start', 'camera'], Number(v))}
                />
            </Section>

            <Section title={camera.name ?? `Camera ${index}`}>
                <Row label="Name">
                    <input
                        className="text"
                        value={camera.name ?? ''}
                        placeholder={`Camera ${index}`}
                        onChange={(e) => edit(cp('name'), e.target.value || undefined)}
                    />
                </Row>
                <Select
                    label="Node"
                    value={String(camera.node)}
                    options={doc.nodes.map((n, i) => ({ value: String(i), label: n.name ?? `Node ${i}` }))}
                    onChange={(v) => edit(cp('node'), Number(v))}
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
                    <button type="button" disabled={!viewer?.state.loaded} onClick={() => viewer?.setCamera(index)}>
                        Go to camera
                    </button>
                </Row>
            </Section>

            <Section title="Constraints">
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

export { CamerasPanel };
