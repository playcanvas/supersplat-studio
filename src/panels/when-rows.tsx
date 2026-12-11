import type { Action, ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import {
    SOURCE_EVENTS,
    addWhen,
    allSources,
    parseWhenKey,
    removeWhen,
    sourceKey,
    sourceKind,
    sourceName,
    whenKey,
    whenLabel,
    whensOf
} from '../scene/events';
import type { When } from '../scene/events';
import { SourcePicker, WhenList } from '../ui-kit';

const KIND_ICONS: Record<string, string> = { volume: 'node-box', annotation: 'annotation', animation: 'play' };
const GROUP_LABELS: Record<string, string> = { volume: 'Volumes', annotation: 'Annotations', animation: 'Animations' };

// the row standing for the scene starting, which the `start` fields hold
const START = 'scene:start';

/**
 * Every source, grouped by kind, with the events not already among a target's rows, for a picker.
 *
 * @param doc - The document.
 * @param whens - The target's rows.
 * @returns The picker's groups.
 */
const pickerGroups = (doc: ExperienceSettingsV3, whens: When[]) =>
    allSources(doc).map(({ kind, sources }) => ({
        label: GROUP_LABELS[kind],
        sources: sources
            .map((source) => ({
                key: sourceKey(source),
                label: sourceName(doc, source),
                icon: KIND_ICONS[kind],
                events: SOURCE_EVENTS[kind]
                    .filter(({ event }) => !whens.some((w) => whenKey(w) === whenKey({ source, event })))
                    .map(({ event, pick }) => ({ key: event, label: pick }))
            }))
            // a source whose every event is a row already isn't offered
            .filter((source) => source.events.length)
    }));

type WhenRowsProps = {
    doc: ExperienceSettingsV3;
    /** The document with the rows changed, as one edit. */
    onChange: (doc: ExperienceSettingsV3) => void;
    /** What the rows mean: "Plays when". */
    title: string;
    /** Whether an action is the target's. */
    matches: (action: Action) => boolean;
    /** The action a new row adds. */
    action: Action;
    /** Something to know about a row. */
    warning?: (when: When) => string | undefined;
    /** "The scene starts", where the target has a start field for it. */
    start?: { on: boolean; set: (on: boolean) => void };
    /** What shows with no rows. */
    empty?: string;
};

/**
 * A target's "When…" rows, read from and written to the sources' `on` lists: each row a source and
 * an event whose list runs the target's action, a picker of every source to add one, and, where the
 * target has one, the scene starting.
 *
 * @param props - The document, what a change does, and what the rows mean.
 * @returns The rows.
 */
const WhenRows = ({ doc, onChange, title, matches, action, warning, start, empty }: WhenRowsProps) => {
    const whens = whensOf(doc, matches);
    const rows = [
        ...(start?.on ? [{ key: START, label: 'the scene starts', icon: 'colors' }] : []),
        ...whens.map((when) => ({
            key: whenKey(when),
            label: whenLabel(doc, when),
            icon: KIND_ICONS[sourceKind(when.source)],
            warning: warning?.(when)
        }))
    ];
    const groups = [
        ...(start && !start.on
            ? [
                  {
                      label: 'Scene',
                      sources: [
                          {
                              key: 'scene',
                              label: 'The scene',
                              icon: 'colors',
                              events: [{ key: 'start', label: 'It starts' }]
                          }
                      ]
                  }
              ]
            : []),
        ...pickerGroups(doc, whens)
    ];
    return (
        <WhenList
            title={title}
            rows={rows}
            empty={empty}
            onRemove={(key) => {
                if (key === START) start?.set(false);
                else onChange(removeWhen(doc, parseWhenKey(key), matches));
            }}
            picker={
                <SourcePicker
                    label="When…"
                    groups={groups}
                    empty="Add a volume, an annotation or an animation first"
                    onPick={(source, event) => {
                        if (source === 'scene') start?.set(true);
                        else onChange(addWhen(doc, parseWhenKey(`${source}:${event}`), action, matches));
                    }}
                />
            }
        />
    );
};

export { KIND_ICONS, pickerGroups, WhenRows };
