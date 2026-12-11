import { useState } from 'react';

import { SourcePicker, WhenList } from './when-list';
import type { PickerGroup } from './when-list';

// The gallery's "When…" rows: an animation's, with a picker of a few sources and a warning on one

const GROUPS: PickerGroup[] = [
    {
        label: 'Volumes',
        sources: [
            {
                key: 'door',
                label: 'Doorway',
                icon: 'node-box',
                events: [
                    { key: 'enter', label: 'The camera enters' },
                    { key: 'exit', label: 'The camera leaves' },
                    { key: 'click', label: 'It is clicked' }
                ]
            }
        ]
    },
    {
        label: 'Annotations',
        sources: [
            {
                key: 'cat',
                label: 'Cat',
                icon: 'annotation',
                events: [
                    { key: 'select', label: 'It opens' },
                    { key: 'deselect', label: 'It closes' }
                ]
            }
        ]
    }
];

const LABELS: Record<string, string> = {
    'door:enter': 'the camera enters Doorway',
    'door:exit': 'the camera leaves Doorway',
    'door:click': 'Doorway is clicked',
    'cat:select': 'Cat opens',
    'cat:deselect': 'Cat closes'
};

/** The gallery's when rows. */
const GalleryWhen = () => {
    const [rows, setRows] = useState<string[]>(['door:enter', 'cat:select']);
    return (
        <div className="w-[320px] rounded-kit-island bg-kit-primary" data-gallery="when">
            <WhenList
                title="Plays when"
                rows={rows.map((key) => ({
                    key,
                    label: LABELS[key],
                    icon: key.startsWith('door') ? 'node-box' : 'annotation',
                    warning: key === 'cat:select' ? 'It takes the camera from the visitor' : undefined
                }))}
                onRemove={(key) => setRows(rows.filter((k) => k !== key))}
                picker={
                    <SourcePicker
                        label="When…"
                        groups={GROUPS}
                        onPick={(source, event) => {
                            const key = `${source}:${event}`;
                            if (!rows.includes(key)) setRows([...rows, key]);
                        }}
                    />
                }
                empty="Only when the visitor plays it"
            />
        </div>
    );
};

export { GalleryWhen };
