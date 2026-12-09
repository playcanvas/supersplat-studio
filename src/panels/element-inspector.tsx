import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { Trash2 } from 'lucide-react';

import { formatCount } from '../convert/streamed-sog/progress-model';
import type { Path } from '../scene/edit';
import { isBuilt } from '../scene/project';
import type { Compression, SourceRecord } from '../scene/project';
import { Button } from '../ui/button';
import { Row, Section, Select, TextField } from '../ui/fields';

type Edit = (path: Path, value: unknown) => void;

type ElementInspectorProps = {
    doc: ExperienceSettingsV3;
    type: string;
    index: number;
    edit: Edit;
    /** A project splat's source, and what Studio last found it to be (null: not yet checked). */
    source?: { record: SourceRecord; check: 'ok' | 'missing' | 'unchecked' | null } | null;
    onCompression?: (id: string, compression: Compression) => void;
    onDelete: () => void;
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
    effect: 'Effect',
    trigger: 'Trigger'
};

/**
 * An element Studio has no editor for yet: its name. The splat also shows the file it draws, or
 * in a project the source it is built from and how it is compressed. Its node is set in the tree.
 */
const ElementInspector = ({ doc, type, index, edit, source, onCompression, onDelete }: ElementInspectorProps) => {
    const element = (doc.elements as Record<string, { name?: string; node?: number; gsplat?: number }[]>)[type]?.[
        index
    ];
    if (!element) return null;
    const ep = (...keys: (string | number)[]) => ['elements', type, index, ...keys];
    const title = element.name ?? `${TITLES[type] ?? type} ${index}`;
    const asset = type === 'splat' && element.gsplat !== undefined ? doc.assets.gsplat?.[element.gsplat] : undefined;

    return (
        <Section title={title}>
            <TextField
                label="Name"
                value={element.name ?? ''}
                placeholder={`${TITLES[type] ?? type} ${index}`}
                onChange={(v) => edit(ep('name'), v || undefined)}
            />
            {source && (
                <>
                    <Row label="Source">
                        <span className="truncate text-xs text-muted-foreground" title={source.record.name}>
                            {source.record.name} ({formatCount(source.record.count)} gaussians)
                        </span>
                    </Row>
                    <Select
                        label="Compression"
                        value={source.record.compression.format}
                        options={COMPRESSION}
                        onChange={(format) => onCompression?.(source.record.id, { format })}
                    />
                    <p className="source-state text-xs text-muted-foreground">{stateOf(source)}</p>
                </>
            )}
            {asset && !source && (
                <Row label="File">
                    <span className="truncate text-xs text-muted-foreground">
                        {asset.url} ({asset.format})
                    </span>
                </Row>
            )}
            {type !== 'splat' && (
                <p className="text-xs text-muted-foreground">Studio can&apos;t edit {type} elements yet.</p>
            )}
            {/* one the start or an animation uses is refused, with the reason */}
            <Row label="">
                <Button size="sm" variant="outline" className="text-destructive" onClick={onDelete}>
                    <Trash2 />
                    Delete
                </Button>
            </Row>
        </Section>
    );
};

export { ElementInspector };
