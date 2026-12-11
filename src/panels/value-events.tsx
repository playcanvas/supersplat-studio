import type { TrackTarget } from '@playcanvas/supersplat-viewer/settings';
import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';

import { addSet, parseWhenKey, removeSet, setWhens, sourceKind, updateSet, whenKey, whenLabel } from '../scene/events';
import type { Scene } from '../scene/ops';
import { Button, Dialog, Icon, NumericInput, SliderRow, SourcePicker, WhenList } from '../ui-kit';
import type { ContextMenuItem } from '../ui-kit';

import { KIND_ICONS, pickerGroups } from './when-rows';

// A value changed by events, as Blender's per-row menus: a value row's right-click menu has
// "Change when…", opening the value's "When…" rows (each sets it to a value over a time), and a
// marker beside it shows it has some. The rows are `set` actions in the sources' lists.

/** A value events can change: its target and name as a track's, its label, and its range. */
type ValueRef = {
    target: TrackTarget;
    name: string;
    label: string;
    /** Its value now, which a new row sets it to. */
    value: number;
    min?: number;
    max?: number;
    step?: number;
};

type ValueEvents = { scene: Scene; open: (ref: ValueRef) => void };

const ValueEventsContext = createContext<ValueEvents | null>(null);

type ProviderProps = {
    scene: Scene;
    /** The scene with a value's rows changed, as one edit. */
    apply: (scene: Scene) => void;
    children: ReactNode;
};

/**
 * Lets the value rows inside open their "Change when…" rows, shown in a dialog.
 *
 * @param props - The scene, what a change does, and the rows.
 * @returns The rows, and the dialog while open.
 */
const ValueEventsProvider = ({ scene, apply, children }: ProviderProps) => {
    const [open, setOpen] = useState<ValueRef | null>(null);
    return (
        <ValueEventsContext.Provider value={{ scene, open: setOpen }}>
            {children}
            {open && <ChangeWhenDialog scene={scene} value={open} apply={apply} onClose={() => setOpen(null)} />}
        </ValueEventsContext.Provider>
    );
};

/**
 * A value row's "Change when…" menu row, and the marker to show beside it when events change it.
 *
 * @param ref - The value.
 * @returns The menu rows and the marker.
 */
const useValueEvents = (ref: ValueRef): { menu: ContextMenuItem[]; marker?: ReactNode } => {
    const events = useContext(ValueEventsContext);
    if (!events) return { menu: [] };
    const rows = setWhens(events.scene.doc, ref.target, ref.name);
    const menu = [{ text: 'Change when…', icon: 'trigger', onSelect: () => events.open(ref) }];
    const marker = rows.length ? (
        <button
            type="button"
            className="value-events-marker"
            aria-label={`${ref.label}: changed by events`}
            data-tooltip={`Changes when ${rows.map((r) => whenLabel(events.scene.doc, r.when)).join(', ')}`}
            data-tooltip-side="left"
            onClick={() => events.open(ref)}
        >
            <Icon name="trigger" size={12} />
        </button>
    ) : undefined;
    return { menu, marker };
};

type DialogProps = {
    scene: Scene;
    value: ValueRef;
    apply: (scene: Scene) => void;
    onClose: () => void;
};

// A value's rows: each sets it to a value over a time when its source's event fires
const ChangeWhenDialog = ({ scene, value, apply, onClose }: DialogProps) => {
    const { doc } = scene;
    const { target, name } = value;
    const rows = setWhens(doc, target, name);
    const change = (next: typeof doc) => apply({ ...scene, doc: next });
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    return (
        <Dialog
            title={`Change ${value.label.toLowerCase()} when`}
            icon="trigger"
            className="change-when"
            footer={
                <Button variant="primary" onClick={onClose}>
                    Done
                </Button>
            }
        >
            <WhenList
                title="Changes when"
                empty="Nothing changes it yet"
                rows={rows.map((row) => ({
                    key: whenKey(row.when),
                    label: whenLabel(doc, row.when),
                    icon: KIND_ICONS[sourceKind(row.when.source)],
                    detail: (
                        <>
                            to
                            <NumericInput
                                label="To"
                                className="change-when-value"
                                value={row.value}
                                min={value.min}
                                max={value.max}
                                step={value.step}
                                onChange={(v) => change(updateSet(doc, row.when, target, name, { value: v }))}
                            />
                            over
                            <NumericInput
                                label="Over (seconds)"
                                className="change-when-duration"
                                value={row.duration}
                                min={0}
                                step={0.1}
                                onChange={(v) => change(updateSet(doc, row.when, target, name, { duration: v }))}
                            />
                            s
                        </>
                    )
                }))}
                onRemove={(key) => change(removeSet(doc, parseWhenKey(key), target, name))}
                picker={
                    <SourcePicker
                        label="When…"
                        groups={pickerGroups(
                            doc,
                            rows.map((r) => r.when)
                        )}
                        empty="Add a volume, an annotation or an animation first"
                        onPick={(source, event) =>
                            change(addSet(doc, parseWhenKey(`${source}:${event}`), target, name, value.value))
                        }
                    />
                }
            />
        </Dialog>
    );
};

/**
 * A keyed value's menu rows, as its diamond's: key it at the playhead, or remove the key there.
 *
 * @param keyed - Whether it is keyed at the playhead.
 * @param onKey - Keys it.
 * @param onUnkey - Removes its key.
 * @returns The rows.
 */
const keyMenu = (keyed: boolean, onKey: () => void, onUnkey: () => void): ContextMenuItem[] => [
    { text: 'Key', icon: 'key-add', onSelect: onKey },
    { text: 'Remove key', icon: 'key-remove', disabled: !keyed, onSelect: onUnkey }
];

type ValueSliderRowProps = {
    label: string;
    title?: string;
    value: number;
    onChange: (value: number) => void;
    min: number;
    max: number;
    step?: number;
    /** The value's target and name, as a track's. */
    target: TrackTarget;
    name: string;
    /** Beside the control, before the events marker, such as a KeyButton. */
    adornment?: ReactNode;
    /** Menu rows before Change when…, such as Key and Remove key. */
    menu?: ContextMenuItem[];
};

/**
 * A number with a slider, which events can change: its menu has Change when…, and a marker beside
 * it shows events change it.
 *
 * @param props - The slider row's props, and the value's target and name.
 * @returns The row.
 */
const ValueSliderRow = ({ target, name, adornment, menu = [], ...row }: ValueSliderRowProps) => {
    const events = useValueEvents({
        target,
        name,
        label: row.label,
        value: row.value,
        min: row.min,
        max: row.max,
        step: row.step
    });
    return (
        <SliderRow
            {...row}
            menu={[...menu, ...events.menu]}
            adornment={
                adornment || events.marker ? (
                    <>
                        {adornment}
                        {events.marker}
                    </>
                ) : undefined
            }
        />
    );
};

export type { ValueRef };
export { keyMenu, useValueEvents, ValueEventsProvider, ValueSliderRow };
