import { useId } from 'react';
import type { ReactNode } from 'react';

import { booleanField, choiceField, colorField, numberField, RowClipboard, textField, vectorField } from './clipboard';
import type { ContextMenuItem } from './context-menu';
import { ColorInput, SelectInput, SliderInput, TextInput, Toggle, VectorInput } from './inputs';
import type { Vec3 } from './inputs';
import { PropertyRow, RowContext } from './row';

// A property row and its control in one, as the editor's panels build them: each copies and
// pastes its value from its right-click menu, and with its section's

type RowProps<T> = {
    label: string;
    /** The label's tooltip. */
    title?: string;
    value: T;
    onChange: (value: T) => void;
    disabled?: boolean;
    /** Beside the control, such as a KeyButton. */
    adornment?: ReactNode;
    /** More rows for its right-click menu, after Copy and Paste. */
    menu?: (ContextMenuItem | null)[];
};

/**
 * A text field in a row.
 *
 * @param props - The label, tooltip, value, change handler and placeholder.
 * @returns The row.
 */
const TextRow = ({
    label,
    title,
    value,
    onChange,
    disabled,
    placeholder,
    maxLength,
    multiline,
    focusOnShow
}: RowProps<string> & { placeholder?: string; maxLength?: number; multiline?: boolean; focusOnShow?: boolean }) => (
    <PropertyRow label={label} title={title} clipboard={textField(value, onChange)}>
        <TextInput
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            maxLength={maxLength}
            multiline={multiline}
            focusOnShow={focusOnShow}
            onChange={onChange}
        />
    </PropertyRow>
);

type SliderRowProps = RowProps<number> & { min: number; max: number; step?: number };

/**
 * A number with a slider for its range, in a row.
 *
 * @param props - The label, tooltip, value, change handler, range and step.
 * @returns The row.
 */
const SliderRow = ({ label, title, value, onChange, disabled, adornment, menu, min, max, step }: SliderRowProps) => (
    <PropertyRow
        label={label}
        title={title}
        adornment={adornment}
        menu={menu}
        clipboard={numberField(value, onChange, min, max)}
    >
        <SliderInput value={value} min={min} max={max} step={step} disabled={disabled} onChange={onChange} />
    </PropertyRow>
);

/**
 * Three numbers, X, Y and Z, in a row.
 *
 * @param props - The label, tooltip, value, change handler and step.
 * @returns The row.
 */
const VectorRow = ({
    label,
    title,
    value,
    onChange,
    disabled,
    adornment,
    menu,
    step
}: RowProps<Vec3> & { step?: number }) => (
    <PropertyRow label={label} title={title} adornment={adornment} menu={menu} clipboard={vectorField(value, onChange)}>
        <VectorInput value={value} step={step} disabled={disabled} onChange={onChange} />
    </PropertyRow>
);

type SelectRowProps<T extends string> = RowProps<T> & { options: readonly { value: T; label: string }[] };

/**
 * A choice from a list, in a row.
 *
 * @param props - The label, tooltip, value, change handler and options.
 * @returns The row.
 */
const SelectRow = <T extends string>({ label, title, value, onChange, disabled, options }: SelectRowProps<T>) => (
    <PropertyRow
        label={label}
        title={title}
        clipboard={choiceField(
            value,
            onChange,
            options.map((o) => o.value)
        )}
    >
        <SelectInput value={value} options={options} disabled={disabled} onChange={onChange} />
    </PropertyRow>
);

/**
 * A colour (sRGB, each 0..1) in a row.
 *
 * @param props - The label, tooltip, value and change handler.
 * @returns The row.
 */
const ColorRow = ({ label, title, value, onChange, disabled }: RowProps<Vec3>) => (
    <PropertyRow label={label} title={title} clipboard={colorField(value, onChange)}>
        <ColorInput value={value} disabled={disabled} onChange={onChange} />
    </PropertyRow>
);

/**
 * A label and a switch at the row's end; a click anywhere on the row flips it, as the editor's do.
 *
 * @param props - The label, tooltip, value, change handler and whether it's disabled.
 * @returns The row.
 */
const ToggleRow = ({ label, title, value, onChange, disabled, adornment, menu }: RowProps<boolean>) => {
    const id = useId();
    return (
        <RowContext.Provider value={{ id, label }}>
            <RowClipboard label={label} field={booleanField(value, onChange)} extra={menu}>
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
                    {adornment && (
                        // its own clicks aren't the row's
                        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                        <span className="kit-property-row-adornment" onClick={(e) => e.stopPropagation()}>
                            {adornment}
                        </span>
                    )}
                    <Toggle value={value} onChange={onChange} disabled={disabled} label={label} />
                </div>
            </RowClipboard>
        </RowContext.Provider>
    );
};

export { ColorRow, SelectRow, SliderRow, TextRow, ToggleRow, VectorRow };
