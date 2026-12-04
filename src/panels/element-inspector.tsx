import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { Row, Section, Select } from '../ui/fields';

type Edit = (path: Path, value: unknown) => void;

type ElementInspectorProps = {
    doc: ExperienceSettingsV3;
    type: string;
    index: number;
    edit: Edit;
    onDelete: () => void;
};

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
 * An element Studio has no editor for yet: its name and the node it sits on. The splat also
 * shows the file it draws.
 */
const ElementInspector = ({ doc, type, index, edit, onDelete }: ElementInspectorProps) => {
    const element = (doc.elements as Record<string, { name?: string; node?: number; gsplat?: number }[]>)[type]?.[
        index
    ];
    if (!element) return null;
    const ep = (...keys: (string | number)[]) => ['elements', type, index, ...keys];
    const title = element.name ?? `${TITLES[type] ?? type} ${index}`;
    const asset = type === 'splat' && element.gsplat !== undefined ? doc.assets.gsplat?.[element.gsplat] : undefined;

    return (
        <Section title={title}>
            <Row label="Name">
                <input
                    className="text"
                    value={element.name ?? ''}
                    placeholder={`${TITLES[type] ?? type} ${index}`}
                    onChange={(e) => edit(ep('name'), e.target.value || undefined)}
                />
            </Row>
            {element.node !== undefined && (
                <Select
                    label="Node"
                    value={String(element.node)}
                    options={doc.nodes.map((n, i) => ({ value: String(i), label: n.name ?? `Node ${i}` }))}
                    onChange={(v) => edit(ep('node'), Number(v))}
                />
            )}
            {asset && (
                <Row label="File">
                    <span className="muted">
                        {asset.url} ({asset.format})
                    </span>
                </Row>
            )}
            {type !== 'splat' && (
                <>
                    <p className="empty">Studio can&apos;t edit {type} elements yet.</p>
                    <Row label="">
                        <button type="button" onClick={onDelete}>
                            Delete
                        </button>
                    </Row>
                </>
            )}
        </Section>
    );
};

export { ElementInspector };
