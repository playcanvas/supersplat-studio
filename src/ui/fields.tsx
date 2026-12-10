import type { ReactNode } from 'react';

import {
    booleanField,
    choiceField,
    ColorInput,
    colorField,
    NumericInput,
    PanelSection,
    PropertyRow,
    SelectInput,
    SliderInput,
    TextInput,
    textField,
    ToggleRow,
    VectorInput,
    vectorField,
    numberField
} from '../ui-kit';
import type { Vec3 } from '../ui-kit';

// The inspector's fields, each a row of the UI kit (the SuperSplat editor's look): a label, then
// the control in the panel's control column. Each row's value copies and pastes from its
// right-click menu, and a section's from its header's

// the decimals a step needs: 1 needs none, 0.5 one, 0.01 two
const decimalsOf = (step: number) => {
    const text = String(step);
    const dot = text.indexOf('.');
    return dot < 0 ? 0 : text.length - dot - 1;
};

/**
 * A labelled row holding any controls. With no label, its controls span the row, as for buttons.
 *
 * @param props - The label and the controls.
 * @returns The row.
 */
const Row = ({ label, children }: { label: string; children: ReactNode }) =>
    label ? (
        <PropertyRow label={label}>{children}</PropertyRow>
    ) : (
        <div className="kit-property-row flex-wrap gap-1.5 py-1">{children}</div>
    );

type NumberFieldProps = {
    value: number;
    onChange: (value: number) => void;
    step?: number;
    min?: number;
    max?: number;
    label?: string;
    className?: string;
};

/** A number, typed, stepped or dragged; only finite values in range reach onChange. */
const NumberField = ({ value, onChange, step = 0.01, min, max, label, className }: NumberFieldProps) => (
    <NumericInput
        value={value}
        onChange={onChange}
        step={step}
        precision={Math.max(3, decimalsOf(step))}
        min={min}
        max={max}
        label={label}
        className={className}
    />
);

type TextFieldProps = {
    label: string;
    value: string;
    placeholder?: string;
    onChange: (value: string) => void;
};

const TextField = ({ label, value, placeholder, onChange }: TextFieldProps) => (
    <PropertyRow label={label} clipboard={textField(value, onChange)}>
        <TextInput value={value} placeholder={placeholder} onChange={onChange} />
    </PropertyRow>
);

type SliderProps = {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    onChange: (value: number) => void;
};

/** A number with a slider for its usual range. */
const Slider = ({ label, value, min, max, step = 0.01, onChange }: SliderProps) => (
    <PropertyRow label={label} clipboard={numberField(value, onChange, min, max)}>
        <SliderInput value={value} min={min} max={max} step={step} precision={decimalsOf(step)} onChange={onChange} />
    </PropertyRow>
);

const Vec3Field = ({
    label,
    value,
    onChange,
    step
}: {
    label: string;
    value: Vec3;
    onChange: (value: Vec3) => void;
    step?: number;
}) => (
    <PropertyRow label={label} clipboard={vectorField(value, onChange)}>
        <VectorInput
            value={value}
            onChange={onChange}
            step={step}
            precision={step ? Math.max(3, decimalsOf(step)) : 3}
        />
    </PropertyRow>
);

const Toggle = ({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) => (
    <ToggleRow label={label} value={value} onChange={onChange} clipboard={booleanField(value, onChange)} />
);

const Select = <T extends string>({
    label,
    value,
    options,
    onChange
}: {
    label: string;
    value: T;
    options: readonly { value: T; label: string }[];
    onChange: (value: T) => void;
}) => (
    <PropertyRow
        label={label}
        clipboard={choiceField(
            value,
            onChange,
            options.map((o) => o.value)
        )}
    >
        <SelectInput value={value} options={options} onChange={onChange} />
    </PropertyRow>
);

const ColorField = ({ label, value, onChange }: { label: string; value: Vec3; onChange: (value: Vec3) => void }) => (
    <PropertyRow label={label} clipboard={colorField(value, onChange)}>
        <ColorInput value={value} onChange={onChange} />
    </PropertyRow>
);

type SectionProps = {
    title: string;
    icon?: ReactNode;
    /** A switch in the header; the section's fields show only while it is on. */
    enabled?: boolean;
    onEnabledChange?: (enabled: boolean) => void;
    children?: ReactNode;
};

/** A titled, collapsible group of fields: the kit's panel section. */
const Section = ({ title, icon, enabled, onEnabledChange, children }: SectionProps) => (
    <PanelSection title={title} icon={icon} enabled={enabled} onEnabledChange={onEnabledChange}>
        {children}
    </PanelSection>
);

export type { Vec3 };
export { ColorField, NumberField, Row, Section, Select, Slider, TextField, Toggle, Vec3Field };
