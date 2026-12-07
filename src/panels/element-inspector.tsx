import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import { Trash2 } from 'lucide-react';

import type { Path } from '../scene/edit';
import { Button } from '../ui/button';
import { Row, Section, TextField } from '../ui/fields';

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
 * An element Studio has no editor for yet: its name. The splat also shows the file it draws. Its
 * node is set in the tree.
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
            <TextField
                label="Name"
                value={element.name ?? ''}
                placeholder={`${TITLES[type] ?? type} ${index}`}
                onChange={(v) => edit(ep('name'), v || undefined)}
            />
            {asset && (
                <Row label="File">
                    <span className="truncate text-xs text-muted-foreground">
                        {asset.url} ({asset.format})
                    </span>
                </Row>
            )}
            {type !== 'splat' && (
                <p className="text-xs text-muted-foreground">Studio can&apos;t edit {type} elements yet.</p>
            )}
            {/* the scene's last splat is refused, with the reason */}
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
