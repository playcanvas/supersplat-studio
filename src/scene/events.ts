// Events edited at the target. The format keeps actions on the source that fires them (a volume's
// `on.enter`, an annotation's `on.select`, an animation's `on.end`); Studio shows them on the thing
// they act on, as "When…" rows: "plays when the camera enters Doorway". These read a target's rows
// from the sources' lists and write them back, appending to a source's list and removing only the
// actions that match. "The scene starts" is not a source but the `start` fields, which the
// inspectors map themselves.

import type { Action, ExperienceSettingsV3, TrackTarget } from '@playcanvas/supersplat-viewer/settings';

import { movedCameras } from './animation';
import { setIn } from './edit';
import { elementLabel } from './names';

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

/** The path to a source's entry in the document. */
const sourcePath = (source: EventSource): (string | number)[] => {
    const kind = kindOf(source);
    return kind === 'animation' ? ['animations', indexOf(source)] : ['elements', kind, indexOf(source)];
};

/** A source's name: its own (an element's node's, without), or its kind and index. */
const sourceName = (doc: ExperienceSettingsV3, source: EventSource) => {
    const kind = kindOf(source);
    if (kind !== 'animation') return elementLabel(doc, kind, indexOf(source));
    const entry = sourceEntry(doc, source);
    return entry?.name ?? `Animation ${indexOf(source)}`;
};

/** A row in words around its source's name, as "the camera enters " "Doorway" "". */
const whenParts = (doc: ExperienceSettingsV3, when: When) => {
    const said = SOURCE_EVENTS[kindOf(when.source)].find((e) => e.event === when.event)?.label ?? `{} ${when.event}`;
    const [before, after] = said.split('{}');
    return { before, name: sourceName(doc, when.source), after };
};

/** A row in words, as "the camera enters Doorway". */
const whenLabel = (doc: ExperienceSettingsV3, when: When) => {
    const { before, name, after } = whenParts(doc, when);
    return `${before}${name}${after}`;
};

/** A source as something to select. */
const sourceTarget = (source: EventSource): ActionTarget => ({ kind: kindOf(source), index: indexOf(source) });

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
 * The camera an animation moves that a row's list doesn't make live, so it moves unseen: only an
 * annotation or volume's row, since an animation's events usually follow one on that camera
 * (spec §2.6, camera ownership).
 *
 * @param doc - The document.
 * @param when - The row.
 * @param animation - The animation it plays.
 * @returns The camera's index, or null.
 */
const unseenCamera = (doc: ExperienceSettingsV3, when: When, animation: number) => {
    const played = doc.animations?.[animation];
    const moved = played ? movedCameras(doc, played) : [];
    if (!moved.length || kindOf(when.source) === 'animation') return null;
    const list = sourceEntry(doc, when.source)?.on?.[when.event] ?? [];
    return list.some((a) => a.action === 'setCamera' && moved.includes(a.camera)) ? null : moved[0];
};

/**
 * Starts an animation with the scene, or stops starting it. One that moves cameras opens the
 * experience on the first, unless it opens on one of them already, since animations never make a
 * camera live themselves.
 *
 * @param doc - The document.
 * @param animation - The animation.
 * @param on - Whether it starts with the scene.
 * @returns The document.
 */
const setStarted = (doc: ExperienceSettingsV3, animation: number, on: boolean): ExperienceSettingsV3 => {
    const started = doc.start?.animations ?? [];
    const list = on ? [...started.filter((i) => i !== animation), animation] : started.filter((i) => i !== animation);
    const start = { ...doc.start };
    if (list.length) start.animations = list;
    else delete start.animations;
    const played = doc.animations?.[animation];
    const moved = on && played ? movedCameras(doc, played) : [];
    if (moved.length && !moved.includes(start.camera ?? -1)) start.camera = moved[0];
    return { ...doc, start };
};

// --- set: a value changed when something fires ---

type SetAction = Extract<Action, { action: 'set' }>;

const sameTarget = (a: TrackTarget, b: TrackTarget) => JSON.stringify(a) === JSON.stringify(b);

/** Whether an action sets a value on a target. */
const setsValue = (target: TrackTarget, name: string) => (action: Action) =>
    action.action === 'set' && sameTarget(action.target, target) && name in action.values;

/** A value's rows: each source and event setting it, with the value it goes to and how long it takes. */
const setWhens = (doc: ExperienceSettingsV3, target: TrackTarget, name: string) => {
    const matches = setsValue(target, name);
    return whensOf(doc, matches).map((when) => {
        const action = (sourceEntry(doc, when.source)?.on?.[when.event] ?? []).find(matches) as SetAction;
        const value = action.values[name];
        return { when, value: typeof value === 'number' ? value : value[0], duration: action.duration ?? 0 };
    });
};

// A document with the action setting a value in a source's list changed, or dropped (null)
const changeSet = (
    doc: ExperienceSettingsV3,
    when: When,
    target: TrackTarget,
    name: string,
    change: (action: SetAction) => SetAction | null
) => {
    const list = sourceEntry(doc, when.source)?.on?.[when.event] ?? [];
    const matches = setsValue(target, name);
    const next = list.flatMap((action) => {
        if (!matches(action)) return [action];
        const changed = change(action as SetAction);
        return changed ? [changed] : [];
    });
    return setList(doc, when, next);
};

/**
 * Adds a value's row: a set to a value, at once, appended to the source's list for the event,
 * unless an action there sets it already.
 *
 * @param doc - The document.
 * @param when - The source and event.
 * @param target - The value's target.
 * @param name - The value's name.
 * @param value - What it goes to.
 * @returns The document.
 */
const addSet = (doc: ExperienceSettingsV3, when: When, target: TrackTarget, name: string, value: number) =>
    addWhen(doc, when, { action: 'set', target, values: { [name]: value } }, setsValue(target, name));

/**
 * Changes what a value's row sets it to, or how long it takes (shared by the values its action sets).
 *
 * @param doc - The document.
 * @param when - The source and event.
 * @param target - The value's target.
 * @param name - The value's name.
 * @param change - Its new value or duration.
 * @param change.value - What it goes to.
 * @param change.duration - Seconds it takes; 0 is at once.
 * @returns The document.
 */
const updateSet = (
    doc: ExperienceSettingsV3,
    when: When,
    target: TrackTarget,
    name: string,
    { value, duration }: { value?: number; duration?: number }
) =>
    changeSet(doc, when, target, name, (action) => {
        const next: SetAction = { ...action, values: { ...action.values } };
        if (value !== undefined) next.values[name] = value;
        if (duration !== undefined) {
            if (duration > 0) next.duration = duration;
            else delete next.duration;
        }
        return next;
    });

/**
 * Removes a value's row: the value from its action, and the action once it sets nothing else.
 *
 * @param doc - The document.
 * @param when - The source and event.
 * @param target - The value's target.
 * @param name - The value's name.
 * @returns The document.
 */
const removeSet = (doc: ExperienceSettingsV3, when: When, target: TrackTarget, name: string) =>
    changeSet(doc, when, target, name, (action) => {
        const { [name]: _, ...values } = action.values;
        return Object.keys(values).length ? { ...action, values } : null;
    });

// --- actions in words ---

/** Something an action names, for a tool to select. */
type ActionTarget = {
    kind: 'animation' | 'camera' | 'annotation' | 'effect' | 'splat' | 'node' | 'volume';
    index: number;
};

// A table entry's name, or its kind and index
const nameOf = (list: readonly { name?: string; title?: string }[] | undefined, index: number, kind: string) => {
    const entry = list?.[index];
    return entry?.name ?? entry?.title ?? `${kind} ${index}`;
};

/** A track target in words: what a set changes. */
const targetName = (doc: ExperienceSettingsV3, target: TrackTarget) => {
    if ('splat' in target) return elementLabel(doc, 'splat', target.splat);
    if ('camera' in target) return elementLabel(doc, 'camera', target.camera);
    if ('node' in target) return nameOf(doc.nodes, target.node, 'Node');
    if ('sound' in target) return elementLabel(doc, 'sound', target.sound);
    if ('effect' in target) return elementLabel(doc, 'effect', target.effect);
    return target.setting === 'background.skybox'
        ? 'the sky'
        : target.setting === 'rendering.fog'
          ? 'the fog'
          : target.setting;
};

// Words around a name, and what the name selects
const phrase = (before: string, name: string, after = '', target?: ActionTarget) => ({
    text: `${before}${name}${after}`,
    before,
    name,
    after,
    target
});

/**
 * An action in words, as "plays Tour": its whole text, the text around the name it acts on, and
 * what the name selects.
 *
 * @param doc - The document.
 * @param action - The action.
 * @returns Its words, and what it names.
 */
const describeAction = (
    doc: ExperienceSettingsV3,
    action: Action
): { text: string; before: string; name: string; after: string; target?: ActionTarget } => {
    switch (action.action) {
        case 'playAnimation':
        case 'stopAnimation':
            return phrase(
                action.action === 'playAnimation' ? 'plays ' : 'stops ',
                nameOf(doc.animations, action.animation, 'Animation'),
                '',
                { kind: 'animation', index: action.animation }
            );
        case 'setCamera':
            return phrase('makes ', elementLabel(doc, 'camera', action.camera), ' live', {
                kind: 'camera',
                index: action.camera
            });
        case 'selectAnnotation':
            return phrase('opens ', elementLabel(doc, 'annotation', action.annotation), '', {
                kind: 'annotation',
                index: action.annotation
            });
        case 'set': {
            const { target } = action;
            const kind = Object.keys(target)[0];
            const selects: ActionTarget | undefined =
                kind === 'splat' || kind === 'camera' || kind === 'node' || kind === 'effect'
                    ? { kind, index: (target as Record<string, number>)[kind] }
                    : undefined;
            const name = targetName(doc, target);
            const names = Object.keys(action.values);
            const switched = names.length === 1 ? Number(action.values[names[0]]) >= 0.5 : false;
            // a splat shown or hidden, an effect switched, in words
            if (names.length === 1 && kind === 'splat' && names[0] === 'visible') {
                return phrase(switched ? 'shows ' : 'hides ', name, '', selects);
            }
            if (names.length === 1 && kind === 'effect' && names[0] === 'enabled') {
                return phrase(switched ? 'switches on ' : 'switches off ', name, '', selects);
            }
            const values = Object.entries(action.values)
                .map(([n, value]) => `${n} to ${typeof value === 'number' ? value : value.join(', ')}`)
                .join(', ');
            const over = action.duration ? ` over ${action.duration} s` : '';
            return phrase('sets ', name, ` ${values}${over}`, selects);
        }
        case 'playSound':
        case 'stopSound':
            return phrase(action.action === 'playSound' ? 'plays ' : 'stops ', elementLabel(doc, 'sound', action.sound));
        case 'openScene':
            return phrase('opens the scene ', action.scene);
        case 'custom':
            return phrase('tells the page ', `"${action.name}"`);
        default:
            return phrase('', (action as { action: string }).action);
    }
};

/** What a source's event does, as one list per source and event, for an overview. */
const eventLists = (doc: ExperienceSettingsV3) =>
    allSources(doc).flatMap(({ kind, sources }) =>
        sources.flatMap((source) => {
            const on = sourceEntry(doc, source)?.on ?? {};
            return SOURCE_EVENTS[kind].flatMap(({ event }) =>
                on[event]?.length ? [{ when: { source, event }, actions: on[event]! }] : []
            );
        })
    );

/**
 * A source's list for an event, rewritten: an action changed, removed or moved up.
 *
 * @param doc - The document.
 * @param when - The source and event.
 * @param list - The new list.
 * @returns The document.
 */
const setActions = (doc: ExperienceSettingsV3, when: When, list: Action[]) => setList(doc, when, list);

export type { ActionTarget, EventSource, When };
export {
    SOURCE_EVENTS,
    addSet,
    addWhen,
    describeAction,
    eventLists,
    removeSet,
    setActions,
    setWhens,
    targetName,
    updateSet,
    allSources,
    kindOf as sourceKind,
    parseWhenKey,
    removeWhen,
    sourceKey,
    sourceName,
    sourcePath,
    sourceTarget,
    setStarted,
    unseenCamera,
    whenKey,
    whenLabel,
    whenParts,
    whensOf
};
