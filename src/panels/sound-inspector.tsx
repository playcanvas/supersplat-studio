import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import type { Keying } from '../app/use-keying';
import type { Path } from '../scene/edit';
import { elementLabel } from '../scene/names';
import { Button, KeyButton, NumericInput, PanelSection, PropertyRow, TextRow, ToggleRow, useTimeValue } from '../ui-kit';

import { keyMenu, ValueSliderRow } from './value-events';
import { WhenRows } from './when-rows';

type SoundInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The sound's index in `elements.sound`. */
    index: number;
    edit: (path: Path, value: unknown) => void;
    /** Keying while the timeline previews an animation: gain and pitch key there. */
    keying: Keying;
    /** The document with its "When…" rows changed, as one edit. */
    onChange: (doc: ExperienceSettingsV3) => void;
    /** Where Studio reads an asset's file, for hearing it; null when it can't. */
    assetUrl: ((url: string) => string) | null;
    /** How far it's heard when it becomes 3D, in its node's units: as far as the view takes in there. */
    reach: () => number;
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

type Level = 'gain' | 'pitch';

/**
 * One sound: its file, which can be heard here; its gain and pitch, keyed while the timeline
 * previews an animation; whether it loops; 3D, heard around its node up to a distance (which the
 * view shows as a sphere to drag), or flat, as a backtrack; and what plays and stops it, the scene
 * starting among them.
 */
const SoundInspector = ({ doc, index, edit, keying, onChange, assetUrl, reach, actions }: SoundInspectorProps) => {
    const now = useTimeValue(keying.time);
    const sound = doc.elements?.sound?.[index];
    const url = sound ? doc.assets.audio?.[sound.audio]?.url : undefined;

    // hearing the file here, as the sound plays it, until it ends or is stopped
    const [hearing, setHearing] = useState(false);
    const audio = useRef<HTMLAudioElement | null>(null);
    const stop = () => {
        audio.current?.pause();
        audio.current = null;
        setHearing(false);
    };
    // another sound, or another file, stops it
    useEffect(() => stop, [index, url]);
    const hear = () => {
        if (!sound || !url || !assetUrl) return;
        const media = new Audio(assetUrl(url));
        media.loop = sound.loop;
        media.volume = sound.gain;
        media.preservesPitch = false;
        media.playbackRate = sound.pitch ?? 1;
        media.addEventListener('ended', stop);
        audio.current = media;
        setHearing(true);
        media.play().catch(stop);
    };
    // as its values change while it's heard
    useEffect(() => {
        const media = audio.current;
        if (!media || !sound) return;
        media.loop = sound.loop;
        media.volume = sound.gain;
        media.playbackRate = sound.pitch ?? 1;
    }, [sound]);

    if (!sound) return null;
    const sp = (...keys: (string | number)[]) => ['elements', 'sound', index, ...keys];
    const spatial = sound.distance !== undefined;

    // gain and pitch: the animation's at the playhead while previewing, keyed as they change
    const levelRow = (name: Level, label: string, title: string, min: number, max: number) => {
        const state = keying.animation ? keying.soundState(index, name, now) : 'none';
        const value = keying.shownSound(index, name, now);
        return (
            <ValueSliderRow
                target={{ sound: index }}
                name={name}
                label={label}
                title={keying.animation ? `${title}: a change keys it at the playhead` : title}
                value={value}
                min={min}
                max={max}
                step={0.01}
                menu={
                    keying.animation
                        ? keyMenu(
                              state === 'keyed',
                              () => keying.keySound(index, name, value),
                              () => keying.unkeySound(index, name)
                          )
                        : undefined
                }
                adornment={
                    keying.animation ? (
                        <KeyButton
                            state={state}
                            label={`Key ${name}`}
                            title={state === 'keyed' ? 'Keyed here: click to remove the key' : `Key the ${name} here`}
                            onClick={() =>
                                state === 'keyed' ? keying.unkeySound(index, name) : keying.keySound(index, name, value)
                            }
                        />
                    ) : undefined
                }
                onChange={(v) =>
                    keying.animation
                        ? keying.keySound(index, name, v)
                        : edit(sp(name), name === 'pitch' && v === 1 ? undefined : v)
                }
            />
        );
    };

    return (
        <>
            <PanelSection title="Sound" icon="sound" actions={actions}>
                <TextRow
                    label="Name"
                    value={sound.name ?? ''}
                    placeholder={elementLabel(doc, 'sound', index, false)}
                    onChange={(v) => edit(sp('name'), v || undefined)}
                />
                <PropertyRow
                    label="File"
                    adornment={
                        <Button
                            small
                            icon={hearing ? 'transport-pause' : 'transport-play'}
                            title={hearing ? 'Stop' : 'Hear it, as it plays'}
                            disabled={!assetUrl || !url}
                            onClick={hearing ? stop : hear}
                        />
                    }
                >
                    <span className="truncate text-kit-secondary" data-tooltip={url}>
                        {url ?? 'None'}
                    </span>
                </PropertyRow>
                {levelRow('gain', 'Gain', 'How loud it is, 0 silent to 1 as the file is', 0, 1)}
                {levelRow(
                    'pitch',
                    'Pitch',
                    'How fast it plays, which raises or lowers its pitch with it, as a motor revving: 1 as the file is',
                    0.25,
                    4
                )}
                <ToggleRow
                    label="Loop"
                    title="Plays over and over until something stops it; otherwise once"
                    value={sound.loop}
                    onChange={(v) => edit(sp('loop'), v)}
                />
                <ToggleRow
                    label="3D"
                    title={
                        sound.node === undefined
                            ? 'A sound on no node plays flat'
                            : 'Heard from where its node is, quieter with distance and silent beyond it; otherwise flat, everywhere, as a backtrack'
                    }
                    value={spatial}
                    disabled={sound.node === undefined}
                    onChange={(v) => edit(sp('distance'), v ? Math.max(Math.round(reach() * 1000) / 1000, 0.001) : undefined)}
                />
                {spatial && (
                    <PropertyRow
                        label="Distance"
                        title="How far from its node it's heard, in its node's units: silent beyond. The view shows it as a sphere you can drag"
                    >
                        <NumericInput
                            value={sound.distance!}
                            min={0.01}
                            precision={2}
                            step={0.1}
                            onChange={(v) => edit(sp('distance'), v)}
                        />
                    </PropertyRow>
                )}
            </PanelSection>

            <PanelSection title="Events" icon="trigger">
                <WhenRows
                    doc={doc}
                    onChange={onChange}
                    title="Plays when"
                    matches={(a) => a.action === 'playSound' && a.sound === index}
                    action={{ action: 'playSound', sound: index }}
                    start={{ on: sound.autoplay, set: (on) => edit(sp('autoplay'), on) }}
                    empty="Not yet"
                />
                <WhenRows
                    doc={doc}
                    onChange={onChange}
                    title="Stops when"
                    matches={(a) => a.action === 'stopSound' && a.sound === index}
                    action={{ action: 'stopSound', sound: index }}
                    empty={sound.loop ? 'Never: it loops' : 'When it ends'}
                />
            </PanelSection>
        </>
    );
};

export { SoundInspector };
