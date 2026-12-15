import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import { formatCount } from '../convert/streamed-sog/progress-model';
import type { Path } from '../scene/edit';
import { elementLabel } from '../scene/names';
import { isBuilt } from '../scene/project';
import type { Compression, SourceRecord } from '../scene/project';
import { PanelSection, PropertyRow, SelectRow, TextRow } from '../ui-kit';

import { KIND_ICONS } from './outliner';
import { ValueSliderRow } from './value-events';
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
    actions
}: ElementInspectorProps) => {
    const element = (
        doc.elements as Record<string, { name?: string; node?: number; gsplat?: number; opacity?: number }[]>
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
                    <ValueSliderRow
                        label="Opacity"
                        title="How opaque its gaussians are, 0 hidden to 1 as made. Events can fade it over a time."
                        value={element.opacity ?? 1}
                        min={0}
                        max={1}
                        step={0.01}
                        target={{ splat: index }}
                        name="opacity"
                        onChange={(v) => edit(ep('opacity'), v)}
                    />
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
