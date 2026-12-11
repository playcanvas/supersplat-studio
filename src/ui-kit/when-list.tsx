import * as Menubar from '@radix-ui/react-menubar';
import type { ReactNode } from 'react';

import { Icon } from './icon';

// Events edited at the target, as "When…" rows: what makes a thing happen, each row a source and
// one of its events, with a picker to add one. Generic: the owner says what the sources are and
// what the rows mean. The picker is a menu of sources grouped by kind, each opening its events
// (typing a name's first letters moves to it, as menus do).

type PickerEvent = { key: string; label: string };

type PickerSource = {
    key: string;
    label: string;
    /** A kit icon's name. */
    icon?: string;
    events: PickerEvent[];
};

type PickerGroup = { label: string; sources: PickerSource[] };

type SourcePickerProps = {
    /** The button's text. */
    label: string;
    groups: PickerGroup[];
    onPick: (source: string, event: string) => void;
    /** What the menu says when there are no sources. */
    empty?: string;
    disabled?: boolean;
};

/**
 * A button opening a menu of sources, grouped by kind; each source opens its events, and choosing
 * one picks the source and the event.
 *
 * @param props - The button's text, the sources, what a pick does, and the menu's empty text.
 * @returns The picker.
 */
const SourcePicker = ({ label, groups, onPick, empty = 'Nothing to choose from', disabled }: SourcePickerProps) => {
    const shown = groups.filter((g) => g.sources.length);
    return (
        <Menubar.Root className="kit-source-picker" aria-label={label}>
            <Menubar.Menu>
                <Menubar.Trigger className="kit-button small" disabled={disabled}>
                    <Icon name="plus" size={13} />
                    {label}
                </Menubar.Trigger>
                <Menubar.Portal>
                    <Menubar.Content className="kit-menu-panel" align="start" sideOffset={2}>
                        {!shown.length && (
                            <Menubar.Item className="kit-menu-row" disabled>
                                <span className="kit-menu-row-text">{empty}</span>
                            </Menubar.Item>
                        )}
                        {shown.map((group, g) => (
                            <Menubar.Group key={group.label}>
                                {g > 0 && <Menubar.Separator className="kit-menu-separator" />}
                                <Menubar.Label className="kit-menu-label">{group.label}</Menubar.Label>
                                {group.sources.map((source) => (
                                    <Menubar.Sub key={source.key}>
                                        <Menubar.SubTrigger className="kit-menu-row">
                                            <span className="kit-menu-row-icon">
                                                {source.icon && <Icon name={source.icon} size={16} />}
                                            </span>
                                            <span className="kit-menu-row-text">{source.label}</span>
                                            <span className="kit-menu-row-postscript">›</span>
                                        </Menubar.SubTrigger>
                                        <Menubar.Portal>
                                            <Menubar.SubContent className="kit-menu-panel" sideOffset={2}>
                                                {source.events.map((event) => (
                                                    <Menubar.Item
                                                        key={event.key}
                                                        className="kit-menu-row"
                                                        onSelect={() => onPick(source.key, event.key)}
                                                    >
                                                        <span className="kit-menu-row-text">{event.label}</span>
                                                    </Menubar.Item>
                                                ))}
                                            </Menubar.SubContent>
                                        </Menubar.Portal>
                                    </Menubar.Sub>
                                ))}
                            </Menubar.Group>
                        ))}
                    </Menubar.Content>
                </Menubar.Portal>
            </Menubar.Menu>
        </Menubar.Root>
    );
};

type WhenRow = {
    key: string;
    /** The row in words. */
    label: string;
    /** A kit icon's name, for the source's kind. */
    icon?: string;
    /** Something to know about the row, shown beside it and on hover. */
    warning?: string;
    /** The row's own settings, under its label, such as a value and how long it takes. */
    detail?: ReactNode;
};

type WhenListProps = {
    /** What the rows mean, before them: "Plays when". */
    title: string;
    rows: WhenRow[];
    onRemove: (key: string) => void;
    /** Adds a row: a {@link SourcePicker}. */
    picker: ReactNode;
    /** What shows with no rows. */
    empty?: string;
};

/**
 * A target's "When…" rows: its title, a row per source and event (with a warning where the owner
 * gives one) that can be removed, and the picker to add another.
 *
 * @param props - The title, the rows, removing one, the picker and the empty text.
 * @returns The list.
 */
const WhenList = ({ title, rows, onRemove, picker, empty = 'Nothing yet' }: WhenListProps) => (
    <div className="kit-when-list" role="group" aria-label={title}>
        <div className="kit-when-title">{title}</div>
        {rows.length ? (
            rows.map((row) => (
                <div key={row.key} className="kit-when-row" data-when={row.key}>
                    <span className="kit-when-icon">{row.icon && <Icon name={row.icon} size={13} />}</span>
                    <span className="kit-when-label">{row.label}</span>
                    {row.warning && (
                        <span className="kit-when-warning" data-tooltip={row.warning} data-tooltip-side="left">
                            !
                        </span>
                    )}
                    <button
                        type="button"
                        className="kit-when-remove"
                        aria-label={`Remove: ${row.label}`}
                        data-tooltip="Remove"
                        onClick={() => onRemove(row.key)}
                    >
                        <Icon name="close" size={12} />
                    </button>
                    {row.detail && <div className="kit-when-detail">{row.detail}</div>}
                </div>
            ))
        ) : (
            <div className="kit-when-empty">{empty}</div>
        )}
        <div className="kit-when-add">{picker}</div>
    </div>
);

export type { PickerEvent, PickerGroup, PickerSource, WhenRow };
export { SourcePicker, WhenList };
