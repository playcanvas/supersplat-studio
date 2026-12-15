import type { ExperienceSettingsV3, SplatTransition } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import type { Keying } from '../app/use-keying';
import { formatCount } from '../convert/streamed-sog/progress-model';
import type { Path } from '../scene/edit';
import { elementLabel } from '../scene/names';
import { isBuilt } from '../scene/project';
import type { Compression, SourceRecord } from '../scene/project';
import {
    KeyButton,
    NumericInput,
    PanelSection,
    PropertyRow,
    SelectRow,
    SliderRow,
    TextRow,
    useTimeValue
} from '../ui-kit';

import { KIND_ICONS } from './outliner';
import { keyMenu, ValueToggleRow } from './value-events';
import { WhenRows } from './when-rows';

type Edit = (path: Path, value: unknown) => void;

type ElementInspectorProps = {
    doc: ExperienceSettingsV3;
    type: string;
    index: number;
    edit: Edit;
    /** A project splat's source, and what Studio last found it to be (null: not yet checked). */
    source?: { record: SourceRecord; check: 'ok' | 'missing' | 'unchecked' | null } | null;
    onCompression?: (id: string, compression: Compression) => void;
    /** The document with an annotation's "When…" rows changed, as one edit. */
    onChange: (doc: ExperienceSettingsV3) => void;
    /** Keying while the timeline previews an animation: a splat's Visible keys there. */
    keying: Keying;
    /** Buttons in its header bar. */
    actions?: ReactNode;
};

const COMPRESSION: { value: Compression['format']; label: string }[] = [
    { value: 'sog', label: 'SOG' },
    { value: 'streamed-sog', label: 'Streamed SOG' }
];

// a source's state, in words: the source itself first, then its build
const stateOf = ({ record, check }: NonNullable<ElementInspectorProps['source']>) =>
    check === 'missing'
        ? "Studio can't find the source. Its proxy shows meanwhile."
        : isBuilt(record)
          ? check === 'unchecked'
              ? 'Built. Build checks the source for changes.'
              : 'Built from the source as it is.'
          : record.built
            ? 'Needs building: the source or its compression has changed. Its proxy shows meanwhile.'
            : 'Not built yet: its proxy shows meanwhile.';

const APPEARANCES: { value: SplatTransition['type']; label: string }[] = [
    { value: 'fade', label: 'Fade' },
    { value: 'dissolve', label: 'Dissolve' },
    { value: 'reveal', label: 'Reveal' },
    { value: 'scatter', label: 'Scatter' }
];

/** How a splat appears when its element gives no transition, as the viewer plays it. */
const DEFAULT_TRANSITION: SplatTransition = { type: 'fade', duration: 0.5 };

// A transition as written: none when it's the default
const written = (transition: SplatTransition) =>
    Object.keys(transition).length === 2 &&
    transition.type === DEFAULT_TRANSITION.type &&
    transition.duration === DEFAULT_TRANSITION.duration
        ? undefined
        : transition;

type TransitionRowsProps = {
    doc: ExperienceSettingsV3;
    transition: SplatTransition;
    onChange: (transition: SplatTransition | undefined) => void;
};

// How a splat appears and disappears: the kind, its length, and the kind's own settings
const TransitionRows = ({ doc, transition, onChange }: TransitionRowsProps) => {
    const set = (fields: Partial<SplatTransition>) => onChange(written({ ...transition, ...fields }));
    return (
        <>
            <SelectRow
                label="Appear by"
                title="How it appears when it becomes visible; it disappears the same way backwards"
                value={transition.type}
                options={APPEARANCES}
                // the settings belong to their kind
                onChange={(type) => onChange(written({ type, duration: transition.duration }))}
            />
            <PropertyRow label="Duration (s)">
                <NumericInput
                    value={transition.duration}
                    min={0}
                    precision={2}
                    step={0.1}
                    onChange={(duration) => set({ duration })}
                />
            </PropertyRow>
            {transition.type === 'reveal' && (
                <>
                    <SelectRow
                        label="From"
                        title="Where it grows from"
                        value={String(transition.from ?? '')}
                        options={[
                            { value: '', label: 'Its centre' },
                            ...doc.nodes.map((node, i) => ({ value: String(i), label: node.name ?? `Node ${i}` }))
                        ]}
                        onChange={(v) => set({ from: v === '' ? undefined : Number(v) })}
                    />
                    <SliderRow
                        label="Softness"
                        title="How soft its edge is, as a share of how far it grows"
                        value={transition.softness ?? 0.2}
                        min={0.01}
                        max={1}
                        step={0.01}
                        onChange={(softness) => set({ softness })}
                    />
                </>
            )}
            {transition.type === 'scatter' && (
                <SliderRow
                    label="Distance"
                    title="How far its gaussians fly in from, as a share of its radius"
                    value={transition.distance ?? 0.5}
                    min={0.01}
                    max={2}
                    step={0.01}
                    onChange={(distance) => set({ distance })}
                />
            )}
            {transition.type === 'dissolve' && (
                <SliderRow
                    label="Grain"
                    title="The size of the patches that appear together, as a share of its radius; 0 shows each gaussian at its own moment"
                    value={transition.grain ?? 0}
                    min={0}
                    max={0.5}
                    step={0.01}
                    onChange={(grain) => set({ grain: grain || undefined })}
                />
            )}
        </>
    );
};

const TITLES: Record<string, string> = {
    splat: 'Splat',
    annotation: 'Annotation',
    sound: 'Sound',
    collision: 'Collision',
    volume: 'Volume',
    effect: 'Effect'
};

/**
 * An element Studio has no editor for yet: its name. The splat also shows the file it draws, or
 * in a project the source it is built from and how it is compressed. Its node is set in the tree.
 */
const ElementInspector = ({
    doc,
    type,
    index,
    edit,
    source,
    onCompression,
    onChange,
    keying,
    actions
}: ElementInspectorProps) => {
    const now = useTimeValue(keying.time);
    const element = (
        doc.elements as Record<
            string,
            {
                name?: string;
                node?: number;
                gsplat?: number;
                visible?: boolean;
                transition?: SplatTransition;
            }[]
        >
    )[type]?.[index];
    if (!element) return null;
    const ep = (...keys: (string | number)[]) => ['elements', type, index, ...keys];
    const asset = type === 'splat' && element.gsplat !== undefined ? doc.assets.gsplat?.[element.gsplat] : undefined;

    return (
        <>
            {/* headed by what it is; its node's header names it */}
            <PanelSection title={TITLES[type] ?? type} icon={KIND_ICONS[type]} actions={actions}>
                <TextRow
                    label="Name"
                    value={element.name ?? ''}
                    placeholder={elementLabel(doc, type, index, false)}
                    onChange={(v) => edit(ep('name'), v || undefined)}
                />
                {type === 'splat' && (
                    <>
                        <ValueToggleRow
                            label="Visible"
                            title={
                                keying.animation
                                    ? 'Whether it shows: a change keys it at the playhead, and each key plays its transition'
                                    : 'Whether it shows. Switching it plays its transition; events and animations can switch it.'
                            }
                            value={keying.shownVisible(index, now)}
                            target={{ splat: index }}
                            name="visible"
                            states={['Hidden', 'Visible']}
                            menu={
                                keying.animation
                                    ? keyMenu(
                                          keying.visibleState(index, now) === 'keyed',
                                          () => keying.keyVisible(index, keying.shownVisible(index, now)),
                                          () => keying.unkeyVisible(index)
                                      )
                                    : undefined
                            }
                            adornment={
                                keying.animation ? (
                                    <KeyButton
                                        state={keying.visibleState(index, now)}
                                        label="Key visible"
                                        title={
                                            keying.visibleState(index, now) === 'keyed'
                                                ? 'Keyed here: click to remove the key'
                                                : 'Key whether it shows here'
                                        }
                                        onClick={() =>
                                            keying.visibleState(index, now) === 'keyed'
                                                ? keying.unkeyVisible(index)
                                                : keying.keyVisible(index, keying.shownVisible(index, now))
                                        }
                                    />
                                ) : undefined
                            }
                            onChange={(v) =>
                                keying.animation ? keying.keyVisible(index, v) : edit(ep('visible'), v ? undefined : false)
                            }
                        />
                        <TransitionRows
                            doc={doc}
                            transition={element.transition ?? DEFAULT_TRANSITION}
                            onChange={(t) => edit(ep('transition'), t)}
                        />
                    </>
                )}
                {source && (
                    <>
                        <PropertyRow label="Source">
                            <span className="truncate text-kit-secondary" data-tooltip={source.record.name}>
                                {source.record.name} ({formatCount(source.record.count)} gaussians)
                            </span>
                        </PropertyRow>
                        <SelectRow
                            label="Compression"
                            value={source.record.compression.format}
                            options={COMPRESSION}
                            onChange={(format) => onCompression?.(source.record.id, { format })}
                        />
                        <p className="source-state text-kit-secondary">{stateOf(source)}</p>
                    </>
                )}
                {asset && !source && (
                    <PropertyRow label="File">
                        <span className="truncate text-kit-secondary">
                            {asset.url} ({asset.format})
                        </span>
                    </PropertyRow>
                )}
                {type === 'annotation' && (
                    <SelectRow
                        label="Camera"
                        title="The camera that frames it: selecting it makes that camera live"
                        value={String(doc.elements?.annotation?.[index]?.camera ?? '')}
                        options={[
                            { value: '', label: 'None: shown in place' },
                            ...(doc.elements?.camera ?? []).map((c, i) => ({
                                value: String(i),
                                label: elementLabel(doc, 'camera', i)
                            }))
                        ]}
                        onChange={(v) => edit(ep('camera'), v === '' ? undefined : Number(v))}
                    />
                )}
                {type !== 'splat' && (
                    <p className="text-kit-secondary">
                        Studio can&apos;t edit {type} elements yet
                        {type === 'annotation' ? ', other than its camera and what opens it' : ''}.
                    </p>
                )}
            </PanelSection>
            {type === 'annotation' && (
                <PanelSection title="Events" icon="trigger">
                    <WhenRows
                        doc={doc}
                        onChange={onChange}
                        title="Opens when"
                        matches={(a) => a.action === 'selectAnnotation' && a.annotation === index}
                        action={{ action: 'selectAnnotation', annotation: index }}
                        empty="When the visitor opens it"
                    />
                </PanelSection>
            )}
        </>
    );
};

export { ElementInspector };
