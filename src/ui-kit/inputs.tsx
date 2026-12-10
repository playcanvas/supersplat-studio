import * as SelectPrimitive from '@radix-ui/react-select';
import * as SliderPrimitive from '@radix-ui/react-slider';
import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from 'react';

import { RowClipboard } from './clipboard';
import type { ClipboardField } from './clipboard';
import { Icon } from './icon';
import { RowContext, useRow } from './row';

// The editor's inputs (PCUI's, restyled by the editor): 24px fields in the value font, a glow on
// hover and a ring on focus in the accent. Each takes its id and accessible name from the row it
// sits in, unless given its own

type Vec3 = [number, number, number];

// a number at a precision, without trailing zeros
const format = (value: number, precision: number) =>
    Number.isFinite(value) ? String(parseFloat(value.toFixed(precision))) : '';

const clamp = (value: number, min?: number, max?: number) =>
    Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value));

type NumericInputProps = {
    value: number;
    onChange: (value: number) => void;
    min?: number;
    max?: number;
    /** Decimals shown and kept. Defaults to 3. */
    precision?: number;
    /** What the arrow keys and a drag of 100px change it by. Defaults to 10^-precision * 10. */
    step?: number;
    /** A short name pinned inside the field, as X, Y and Z in a vector. */
    placeholder?: string;
    disabled?: boolean;
    /** Its accessible name, when not the row's label. */
    label?: string;
    id?: string;
    className?: string;
};

/**
 * A number field, as PCUI's NumericInput: typed (Enter or leaving it commits, Escape reverts), stepped
 * with the arrow keys (Shift for a tenth), or dragged by the handle at its right edge while hovered
 * (one step per 100px, Shift for a tenth; the pointer is locked while dragging).
 *
 * @param props - Its value, change handler, range, precision, step and names.
 * @returns The field.
 */
const NumericInput = ({
    value,
    onChange,
    min,
    max,
    precision = 3,
    step,
    placeholder,
    disabled,
    label,
    id,
    className
}: NumericInputProps) => {
    const row = useRow();
    const unit = step ?? 10 / 10 ** precision;
    // the text while it's being typed; null shows the value
    const [text, setText] = useState<string | null>(null);
    const [dragging, setDragging] = useState(false);
    const drag = useRef({ start: 0, moved: 0 });

    const commit = (next: number) => {
        const v = parseFloat(clamp(next, min, max).toFixed(precision));
        if (Number.isFinite(v) && v !== value) onChange(v);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            e.currentTarget.blur();
        } else if (e.key === 'Escape') {
            setText(null);
            // leaving after the reset commits nothing
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const typed = text === null ? value : parseFloat(text);
            const base = Number.isFinite(typed) ? typed : value;
            setText(null);
            commit(base + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? unit / 10 : unit));
        }
    };

    const onPointerDown = (e: PointerEvent<HTMLSpanElement>) => {
        if (disabled || e.button !== 0) return;
        e.preventDefault();
        drag.current = { start: value, moved: 0 };
        setDragging(true);
        // locked, the pointer can travel past the screen's edge; a browser that refuses still drags
        const target = e.currentTarget;
        try {
            void Promise.resolve(target.requestPointerLock?.()).catch(() => undefined);
            target.setPointerCapture(e.pointerId);
        } catch {
            // no pointer lock or capture here: the drag works while the pointer stays on the handle
        }
    };
    const onPointerMove = (e: PointerEvent<HTMLSpanElement>) => {
        if (!dragging) return;
        drag.current.moved += (e.movementX / 100) * (e.shiftKey ? unit / 10 : unit);
        commit(drag.current.start + drag.current.moved);
    };
    const endDrag = (e: PointerEvent<HTMLSpanElement>) => {
        if (!dragging) return;
        setDragging(false);
        if (document.pointerLockElement) document.exitPointerLock();
        e.currentTarget.releasePointerCapture?.(e.pointerId);
    };

    return (
        <span className={['kit-input', disabled && 'disabled', className].filter(Boolean).join(' ')}>
            <input
                id={id ?? row?.id}
                type="text"
                inputMode="decimal"
                aria-label={label ?? row?.label}
                disabled={disabled}
                value={text ?? format(value, precision)}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setText(e.target.value)}
                onBlur={() => {
                    if (text !== null) {
                        const n = parseFloat(text);
                        if (Number.isFinite(n)) commit(n);
                        setText(null);
                    }
                }}
                onKeyDown={onKeyDown}
            />
            {placeholder && <span className="kit-input-placeholder">{placeholder}</span>}
            {!disabled && (
                <span
                    className={dragging ? 'kit-numeric-handle dragging' : 'kit-numeric-handle'}
                    onPointerDown={onPointerDown}
                    onPointerMove={onPointerMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                />
            )}
        </span>
    );
};

type VectorInputProps = {
    value: Vec3;
    onChange: (value: Vec3) => void;
    precision?: number;
    step?: number;
    min?: number;
    max?: number;
    disabled?: boolean;
    /** Placeholders for the fields. Defaults to X, Y and Z. */
    placeholders?: [string, string, string];
};

/**
 * Three number fields in a row, named X, Y and Z.
 *
 * @param props - Its value, change handler and the fields' settings.
 * @returns The fields.
 */
const VectorInput = ({ value, onChange, placeholders = ['X', 'Y', 'Z'], ...rest }: VectorInputProps) => {
    const row = useRow();
    return (
        <span className="kit-vector-input">
            {value.map((v, i) => (
                <NumericInput
                    key={i}
                    {...rest}
                    id={i === 0 ? row?.id : undefined}
                    label={`${row?.label ?? 'Value'} ${placeholders[i]}`}
                    placeholder={placeholders[i]}
                    value={v}
                    onChange={(n) => {
                        const next = [...value] as Vec3;
                        next[i] = n;
                        onChange(next);
                    }}
                />
            ))}
        </span>
    );
};

type SliderInputProps = {
    value: number;
    onChange: (value: number) => void;
    min: number;
    max: number;
    precision?: number;
    step?: number;
    disabled?: boolean;
};

/**
 * A number field beside a thin bar with a handle, as PCUI's SliderInput: typed values may go past
 * the bar's ends only within min and max.
 *
 * @param props - Its value, change handler, range, precision and step.
 * @returns The slider.
 */
const SliderInput = ({ value, onChange, min, max, precision = 2, step, disabled }: SliderInputProps) => {
    const row = useRow();
    const unit = step ?? 10 / 10 ** precision;
    return (
        <span className="kit-slider">
            <NumericInput
                value={value}
                onChange={onChange}
                min={min}
                max={max}
                precision={precision}
                step={unit}
                disabled={disabled}
            />
            <SliderPrimitive.Root
                className="kit-slider-bar"
                min={min}
                max={max}
                step={unit}
                disabled={disabled}
                value={[clamp(value, min, max)]}
                onValueChange={([v]) => {
                    if (Number.isFinite(v)) onChange(parseFloat(v.toFixed(precision)));
                }}
            >
                <SliderPrimitive.Track className="kit-slider-track" />
                <SliderPrimitive.Thumb
                    className="kit-slider-thumb"
                    aria-label={row ? `${row.label} slider` : 'Slider'}
                />
            </SliderPrimitive.Root>
        </span>
    );
};

// Radix's select can't hold an empty value, which some options use for "none"
const EMPTY = '\u0000';

type SelectInputProps<T extends string> = {
    value: T;
    options: readonly { value: T; label: string }[];
    onChange: (value: T) => void;
    disabled?: boolean;
    label?: string;
};

/**
 * A choice from a list, as PCUI's SelectInput: the field, and the list in a layer of its own so
 * panels needn't let it overflow.
 *
 * @param props - Its value, options, change handler and name.
 * @returns The select.
 */
const SelectInput = <T extends string>({ value, options, onChange, disabled, label }: SelectInputProps<T>) => {
    const row = useRow();
    return (
        <SelectPrimitive.Root
            value={value || EMPTY}
            disabled={disabled}
            onValueChange={(v) => onChange((v === EMPTY ? '' : v) as T)}
        >
            <SelectPrimitive.Trigger
                id={row?.id}
                aria-label={label ?? row?.label}
                className={disabled ? 'kit-input kit-select-trigger disabled' : 'kit-input kit-select-trigger'}
            >
                <SelectPrimitive.Value />
                <SelectPrimitive.Icon className="kit-select-arrow">
                    <Icon name="arrow" size={12} />
                </SelectPrimitive.Icon>
            </SelectPrimitive.Trigger>
            <SelectPrimitive.Portal>
                <SelectPrimitive.Content className="kit-select-content" position="popper" sideOffset={2}>
                    <SelectPrimitive.Viewport>
                        {options.map((o) => (
                            <SelectPrimitive.Item
                                key={o.value || EMPTY}
                                value={o.value || EMPTY}
                                className="kit-select-item"
                            >
                                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                                <SelectPrimitive.ItemIndicator className="flex">
                                    <Icon name="check" size={12} />
                                </SelectPrimitive.ItemIndicator>
                            </SelectPrimitive.Item>
                        ))}
                    </SelectPrimitive.Viewport>
                </SelectPrimitive.Content>
            </SelectPrimitive.Portal>
        </SelectPrimitive.Root>
    );
};

type ToggleProps = {
    value: boolean;
    onChange: (value: boolean) => void;
    disabled?: boolean;
    label?: string;
};

/**
 * An on/off switch, 30x16: the accent when on.
 *
 * @param props - Its value, change handler and name.
 * @returns The switch.
 */
const Toggle = ({ value, onChange, disabled, label }: ToggleProps) => {
    const row = useRow();
    return (
        <button
            type="button"
            role="switch"
            id={row?.id}
            className="kit-toggle"
            aria-checked={value}
            aria-label={label ?? row?.label}
            disabled={disabled}
            onClick={(e: MouseEvent) => {
                e.stopPropagation();
                onChange(!value);
            }}
        />
    );
};

type ToggleRowProps = ToggleProps & {
    label: string;
    /** The label's tooltip. */
    title?: string;
    /** Its value, for the right-click menu that copies and pastes it. */
    clipboard?: ClipboardField;
};

/**
 * A label and a switch at the row's end; a click anywhere on the row flips it, as the editor's do.
 *
 * @param props - The label, tooltip, value, change handler and whether it's disabled.
 * @returns The row.
 */
const ToggleRow = ({ label, title, value, onChange, disabled, clipboard }: ToggleRowProps) => {
    const id = useId();
    return (
        <RowContext.Provider value={{ id, label }}>
            <RowClipboard label={label} field={clipboard}>
                {/* the row is a larger target for the switch's pointer users; keyboard users reach the switch */}
                {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
                <div
                    className={disabled ? 'kit-property-row toggle disabled' : 'kit-property-row toggle'}
                    onClick={() => {
                        if (!disabled) onChange(!value);
                    }}
                >
                    <span className="kit-property-row-label" data-tooltip={title} data-tooltip-side="left">
                        {label}
                    </span>
                    <Toggle value={value} onChange={onChange} disabled={disabled} label={label} />
                </div>
            </RowClipboard>
        </RowContext.Provider>
    );
};

// sRGB 0..1 components to and from #rrggbb
const toHex = (c: Vec3) =>
    `#${c
        .map((v) =>
            Math.round(Math.min(1, Math.max(0, v)) * 255)
                .toString(16)
                .padStart(2, '0')
        )
        .join('')}`;
const fromHex = (hex: string): Vec3 => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Vec3;

type ColorInputProps = {
    /** sRGB, each 0..1. */
    value: Vec3;
    onChange: (value: Vec3) => void;
    disabled?: boolean;
    /** Show the hex value beside the swatch. */
    showValue?: boolean;
};

/**
 * A colour: a 44x24 swatch that opens the browser's picker.
 *
 * @param props - Its value (sRGB 0..1), change handler, and whether to show the hex value.
 * @returns The swatch.
 */
const ColorInput = ({ value, onChange, disabled, showValue = true }: ColorInputProps) => {
    const row = useRow();
    const hex = toHex(value);
    return (
        <>
            {showValue && <span className="kit-color-value flex-1 text-right">{hex}</span>}
            <span className="kit-color" style={{ background: hex }}>
                <input
                    id={row?.id}
                    type="color"
                    aria-label={row?.label}
                    disabled={disabled}
                    value={hex}
                    onChange={(e) => onChange(fromHex(e.target.value))}
                />
            </span>
        </>
    );
};

type TextInputProps = {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    label?: string;
    className?: string;
    /** Called when Enter is pressed or the field is left. */
    onCommit?: () => void;
};

/**
 * A text field, as PCUI's TextInput.
 *
 * @param props - Its value, change handler, placeholder and name.
 * @returns The field.
 */
const TextInput = ({ value, onChange, placeholder, disabled, label, className, onCommit }: TextInputProps) => {
    const row = useRow();
    // the caret stays put while the value round-trips through the document
    const ref = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (ref.current && ref.current.value !== value) ref.current.value = value;
    }, [value]);
    return (
        <span className={['kit-input', disabled && 'disabled', className].filter(Boolean).join(' ')}>
            <input
                ref={ref}
                id={row?.id}
                type="text"
                aria-label={label ?? row?.label}
                placeholder={placeholder}
                disabled={disabled}
                defaultValue={value}
                onChange={(e) => onChange(e.target.value)}
                onBlur={onCommit}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                }}
            />
        </span>
    );
};

type ButtonProps = {
    children?: ReactNode;
    /** A kit icon's name, or any element, before the text. */
    icon?: string | ReactNode;
    onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
    /** An action in the accent, or one that removes something. */
    variant?: 'primary' | 'destructive';
    small?: boolean;
    disabled?: boolean;
    title?: string;
    className?: string;
    type?: 'button' | 'submit';
};

/**
 * A button, as PCUI's: 28px, the label in semibold, a glow on hover. With an icon it's the editor's
 * icon button.
 *
 * @param props - Its label, icon, action, variant and state.
 * @returns The button.
 */
const Button = ({
    children,
    icon,
    onClick,
    variant,
    small,
    disabled,
    title,
    className,
    type = 'button'
}: ButtonProps) => (
    <button
        type={type}
        className={['kit-button', variant, small && 'small', className].filter(Boolean).join(' ')}
        data-tooltip={title}
        disabled={disabled}
        onClick={onClick}
    >
        {typeof icon === 'string' ? <Icon name={icon} size={13} /> : icon}
        {children}
    </button>
);

export type { Vec3 };
export { Button, ColorInput, NumericInput, SelectInput, SliderInput, TextInput, Toggle, ToggleRow, VectorInput };
