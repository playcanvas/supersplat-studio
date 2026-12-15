import type { Action } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import {
    addWhen,
    describeAction,
    eventLists,
    parseWhenKey,
    setActions,
    sourceKind,
    sourcePath,
    sourceTarget,
    whenKey,
    whenParts
} from '../scene/events';
import type { ActionTarget, When } from '../scene/events';
import type { Scene, Selection } from '../scene/ops';
import { selectionOf } from '../scene/select';
import { Icon, SourcePicker, TextInput } from '../ui-kit';

import { KIND_ICONS, pickerGroups } from './when-rows';

type EventsPanelProps = {
    scene: Scene;
    /** The scene with an event's actions changed, as one edit. */
    onChange: (scene: Scene) => void;
    /** A value's edit, typing coalesced into one undo step. */
    edit: (path: Path, value: unknown) => void;
    onSelect: (selection: Selection) => void;
};

// actions a page wires up itself, which have no target to show them on
const PAGE_ACTIONS: { label: string; action: Action }[] = [
    { label: 'Tell the page when…', action: { action: 'custom', name: 'event' } },
    { label: 'Open a scene when…', action: { action: 'openScene', scene: 'next-scene' } }
];

/**
 * Every event in the experience and what it does, beside the timeline: each source's event, its
 * actions in order, moved up or removed, each name in them a link selecting what it names.
 * Telling the page and opening another scene, which act on nothing in the scene, are added and
 * named here.
 *
 * @param props - The scene, what a change does, and selecting.
 * @returns The panel.
 */
const EventsPanel = ({ scene, onChange, edit, onSelect }: EventsPanelProps) => {
    const { doc } = scene;
    const lists = eventLists(doc);
    const write = (when: When, list: Action[]) => onChange({ ...scene, doc: setActions(doc, when, list) });
    // a name, as a link to what it names when that can be selected
    const link = (name: string, target?: ActionTarget) => {
        const selection = target ? selectionOf(scene, target) : null;
        return selection ? (
            <button type="button" className="events-link" onClick={() => onSelect(selection)}>
                {name}
            </button>
        ) : (
            name
        );
    };

    return (
        <div className="events-panel">
            <div className="events-list">
                {!lists.length && (
                    <p className="events-empty">
                        Nothing happens on events yet. Add them on what they act on: an animation&apos;s Plays when, a
                        camera&apos;s Becomes live when, a value&apos;s Change when… in its right-click menu. Or tell
                        the page, or open another scene, from here.
                    </p>
                )}
                {lists.map(({ when, actions }) => (
                    <section key={whenKey(when)} className="events-source" data-when={whenKey(when)}>
                        <h3 className="events-when">
                            <Icon name={KIND_ICONS[sourceKind(when.source)]} size={13} />
                            <span>
                                When {whenParts(doc, when).before}
                                {link(whenParts(doc, when).name, sourceTarget(when.source))}
                                {whenParts(doc, when).after}
                            </span>
                        </h3>
                        {actions.map((action, i) => {
                            const { text, before, name, after, target } = describeAction(doc, action);
                            // a field of the action, edited in place
                            const field = (key: string, value: string) => {
                                if (value) edit([...sourcePath(when.source), 'on', when.event, i, key], value);
                            };
                            return (
                                <div key={i} className="events-action" data-action={action.action}>
                                    {action.action === 'custom' ? (
                                        <>
                                            tells the page
                                            <TextInput
                                                label="What it tells the page"
                                                value={action.name}
                                                onChange={(name) => field('name', name)}
                                            />
                                        </>
                                    ) : action.action === 'openScene' ? (
                                        <>
                                            opens the scene
                                            <TextInput
                                                label="The scene's id"
                                                value={action.scene}
                                                onChange={(id) => field('scene', id)}
                                            />
                                        </>
                                    ) : (
                                        <span>
                                            {before}
                                            {link(name, target)}
                                            {after}
                                        </span>
                                    )}
                                    <span className="events-action-tools">
                                        {i > 0 && (
                                            <button
                                                type="button"
                                                className="events-tool"
                                                aria-label="Move up"
                                                data-tooltip="Run it earlier"
                                                onClick={() =>
                                                    write(when, [
                                                        ...actions.slice(0, i - 1),
                                                        action,
                                                        actions[i - 1],
                                                        ...actions.slice(i + 1)
                                                    ])
                                                }
                                            >
                                                ↑
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            className="events-tool"
                                            aria-label={`Remove: ${text}`}
                                            data-tooltip="Remove"
                                            onClick={() =>
                                                write(
                                                    when,
                                                    actions.filter((_, j) => j !== i)
                                                )
                                            }
                                        >
                                            <Icon name="close" size={12} />
                                        </button>
                                    </span>
                                </div>
                            );
                        })}
                    </section>
                ))}
            </div>
            <div className="events-add">
                {PAGE_ACTIONS.map(({ label, action }) => (
                    <SourcePicker
                        key={label}
                        label={label}
                        groups={pickerGroups(doc, [])}
                        empty="Add a volume, an annotation or an animation first"
                        onPick={(source, event) =>
                            onChange({
                                ...scene,
                                // a second one in the same list is added too: the page may want both
                                doc: addWhen(doc, parseWhenKey(`${source}:${event}`), action, () => false)
                            })
                        }
                    />
                ))}
            </div>
        </div>
    );
};

export { EventsPanel };
