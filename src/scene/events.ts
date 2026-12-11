// Events edited at the target. The format keeps actions on the source that fires them (a volume's
// `on.enter`, an annotation's `on.select`, an animation's `on.end`); Studio shows them on the thing
// they act on, as "When…" rows: "plays when the camera enters Doorway". These read a target's rows
// from the sources' lists and write them back, appending to a source's list and removing only the
// actions that match. "The scene starts" is not a source but the `start` fields, which the
// inspectors map themselves.

import type { Action, ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import { setIn } from './edit';

/** A source that fires events, by its index in its table. */
type EventSource = { volume: number } | { annotation: number } | { animation: number };

/** Something firing: a source and one of its events. */
type When = { source: EventSource; event: string };

/**
 * Each kind of source's events: how a row says them (`{}` is the source's name), and how a picker
 * lists them under the source.
 */
const SOURCE_EVENTS: Record<'volume' | 'annotation' | 'animation', { event: string; label: string; pick: string }[]> = {
    volume: [
        { event: 'enter', label: 'the camera enters {}', pick: 'The camera enters' },
        { event: 'exit', label: 'the camera leaves {}', pick: 'The camera leaves' },
        { event: 'click', label: '{} is clicked', pick: 'It is clicked' }
    ],
    annotation: [
        { event: 'select', label: '{} opens', pick: 'It opens' },
        { event: 'deselect', label: '{} closes', pick: 'It closes' }
    ],
    animation: [
        { event: 'end', label: '{} ends', pick: 'It ends' },
        { event: 'interrupt', label: 'the visitor interrupts {}', pick: 'The visitor interrupts it' }
    ]
};

type Kind = keyof typeof SOURCE_EVENTS;

const kindOf = (source: EventSource): Kind => Object.keys(source)[0] as Kind;
const indexOf = (source: EventSource) => Object.values(source)[0] as number;

// The source's entry in the document, with its `on` map
const sourceEntry = (doc: ExperienceSettingsV3, source: EventSource) => {
    const i = indexOf(source);
    const kind = kindOf(source);
    const entry =
        kind === 'animation' ? doc.animations?.[i] : (doc.elements?.[kind] as { on?: object }[] | undefined)?.[i];
    return entry as { name?: string; title?: string; on?: Record<string, Action[] | undefined> } | undefined;
};

// The path to a source's entry
const sourcePath = (source: EventSource): (string | number)[] => {
    const kind = kindOf(source);
    return kind === 'animation' ? ['animations', indexOf(source)] : ['elements', kind, indexOf(source)];
};

/** A source's name: its own, or its kind and index. */
const sourceName = (doc: ExperienceSettingsV3, source: EventSource) => {
    const entry = sourceEntry(doc, source);
    const kind = kindOf(source);
    return entry?.name ?? entry?.title ?? `${kind[0].toUpperCase()}${kind.slice(1)} ${indexOf(source)}`;
};

/** A row in words, as "the camera enters Doorway". */
const whenLabel = (doc: ExperienceSettingsV3, when: When) => {
    const said = SOURCE_EVENTS[kindOf(when.source)].find((e) => e.event === when.event)?.label ?? `{} ${when.event}`;
    return said.replace('{}', sourceName(doc, when.source));
};

/** Every source in the document, by kind, for a picker. */
const allSources = (doc: ExperienceSettingsV3): { kind: Kind; sources: EventSource[] }[] =>
    (
        [
            { kind: 'volume', count: doc.elements?.volume?.length ?? 0 },
            { kind: 'annotation', count: doc.elements?.annotation?.length ?? 0 },
            { kind: 'animation', count: doc.animations?.length ?? 0 }
        ] as const
    ).map(({ kind, count }) => ({
        kind,
        sources: Array.from({ length: count }, (_, i) => ({ [kind]: i }) as EventSource)
    }));

/**
 * The rows a target has: each source and event whose list holds an action it matches, in the
 * order of the document.
 *
 * @param doc - The document.
 * @param matches - Whether an action is the target's (as playing a given animation).
 * @returns The rows.
 */
const whensOf = (doc: ExperienceSettingsV3, matches: (action: Action) => boolean): When[] =>
    allSources(doc).flatMap(({ kind, sources }) =>
        sources.flatMap((source) => {
            const on = sourceEntry(doc, source)?.on ?? {};
            return SOURCE_EVENTS[kind].flatMap(({ event }) =>
                (on[event] ?? []).some(matches) ? [{ source, event }] : []
            );
        })
    );

// A document with a source's list for an event replaced; an empty list goes, and an empty map
const setList = (doc: ExperienceSettingsV3, when: When, list: Action[]): ExperienceSettingsV3 => {
    const entry = sourceEntry(doc, when.source);
    if (!entry) return doc;
    const on: Record<string, Action[] | undefined> = { ...entry.on };
    if (list.length) on[when.event] = list;
    else delete on[when.event];
    return setIn(doc, [...sourcePath(when.source), 'on'], Object.keys(on).length ? on : undefined);
};

/**
 * Adds a row: the action, appended to the source's list for the event, unless an action it
 * matches is there already.
 *
 * @param doc - The document.
 * @param when - The source and event.
 * @param action - What the target does.
 * @param matches - Whether an action is the target's.
 * @returns The document.
 */
const addWhen = (
    doc: ExperienceSettingsV3,
    when: When,
    action: Action,
    matches: (action: Action) => boolean
): ExperienceSettingsV3 => {
    const list = sourceEntry(doc, when.source)?.on?.[when.event] ?? [];
    return list.some(matches) ? doc : setList(doc, when, [...list, action]);
};

/**
 * Removes a row: the actions it matches from the source's list for the event; the others stay.
 *
 * @param doc - The document.
 * @param when - The source and event.
 * @param matches - Whether an action is the target's.
 * @returns The document.
 */
const removeWhen = (
    doc: ExperienceSettingsV3,
    when: When,
    matches: (action: Action) => boolean
): ExperienceSettingsV3 => {
    const list = sourceEntry(doc, when.source)?.on?.[when.event] ?? [];
    return list.some(matches)
        ? setList(
              doc,
              when,
              list.filter((a) => !matches(a))
          )
        : doc;
};

/** A source's key, for lists and pickers. */
const sourceKey = (source: EventSource) => `${kindOf(source)}:${indexOf(source)}`;

/** A row's key, for lists. */
const whenKey = (when: When) => `${sourceKey(when.source)}:${when.event}`;

/** A row back from its key. */
const parseWhenKey = (key: string): When => {
    const [kind, index, event] = key.split(':');
    return { source: { [kind]: Number(index) } as EventSource, event };
};

/**
 * Whether a row takes the camera from the visitor: an annotation or volume playing an animation
 * that drives the view (spec §2.6), which tools warn about.
 *
 * @param doc - The document.
 * @param when - The row.
 * @param animation - The animation it plays.
 * @returns Whether it does.
 */
const takesCamera = (doc: ExperienceSettingsV3, when: When, animation: number) =>
    kindOf(when.source) !== 'animation' &&
    (doc.animations?.[animation]?.tracks ?? []).some(
        (t) => 'camera' in t.target && ['position', 'lookAt', 'fov'].some((v) => v in t.keyframes.values)
    );

export type { EventSource, When };
export {
    SOURCE_EVENTS,
    addWhen,
    allSources,
    kindOf as sourceKind,
    parseWhenKey,
    removeWhen,
    sourceKey,
    sourceName,
    takesCamera,
    whenKey,
    whenLabel,
    whensOf
};
