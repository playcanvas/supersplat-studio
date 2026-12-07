import { useId } from 'react';
import type { ReactNode } from 'react';

import { Input } from './input';
import { Select as SelectRoot, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { Slider as SliderControl } from './slider';
import { Switch } from './switch';

// The inspector's fields, laid out as old Studio's panels are: a short muted label on the left,
// the control filling the rest

type Vec3 = [number, number, number];

const Label = ({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) => (
    <label htmlFor={htmlFor} className="w-24 shrink-0 text-xs text-muted-foreground">
        {children}
    </label>
);

const Row = ({ label, children }: { label: string; children: ReactNode }) => {
    return (
        <div className="flex min-h-7 items-center gap-2">
            {label ? <Label>{label}</Label> : <span className="w-24 shrink-0" />}
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1.5">{children}</div>
        </div>
    );
};

type NumberFieldProps = {
    value: number;
    onChange: (value: number) => void;
    step?: number;
    min?: number;
    max?: number;
    label?: string;
    className?: string;
};

// A number typed in; only finite values reach onChange
const NumberField = ({ value, onChange, step = 0.01, min, max, label, className }: NumberFieldProps) => {
    return (
        <Input
            className={className ?? 'number h-7 w-16 px-2 text-center text-xs md:text-xs'}
            type="number"
            aria-label={label}
            value={Number.isFinite(value) ? +value.toFixed(4) : ''}
            step={step}
            min={min}
            max={max}
            onChange={(e) => {
                const n = e.target.valueAsNumber;
                if (Number.isFinite(n)) onChange(n);
            }}
        />
    );
};

type TextFieldProps = {
    label: string;
    value: string;
    placeholder?: string;
    onChange: (value: string) => void;
};

const TextField = ({ label, value, placeholder, onChange }: TextFieldProps) => {
    const id = useId();
    return (
        <div className="flex items-center gap-2">
            <Label htmlFor={id}>{label}</Label>
            <Input
                id={id}
                className="text h-7 flex-1 px-2 text-xs md:text-xs"
                value={value}
                placeholder={placeholder}
                onChange={(e) => onChange(e.target.value)}
            />
        </div>
    );
};

type SliderProps = {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    onChange: (value: number) => void;
};

// A labelled slider with a number beside it
const Slider = ({ label, value, min, max, step = 0.01, onChange }: SliderProps) => {
    return (
        <div className="flex items-center gap-2">
            <Label>{label}</Label>
            <SliderControl
                aria-label={label}
                className="flex-1"
                min={min}
                max={max}
                step={step}
                value={[value]}
                onValueChange={([v]) => {
                    if (Number.isFinite(v)) onChange(v);
                }}
            />
            <NumberField value={value} onChange={onChange} step={step} label={label} />
        </div>
    );
};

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
}) => {
    return (
        <div className="flex items-center gap-2">
            <Label>{label}</Label>
            <div className="grid flex-1 grid-cols-3 gap-1.5">
                {value.map((v, i) => (
                    <NumberField
                        key={i}
                        className="number h-7 w-full min-w-0 px-1.5 text-center text-xs md:text-xs"
                        label={`${label} ${'xyz'[i]}`}
                        value={v}
                        step={step}
                        onChange={(n) => {
                            const next = [...value] as Vec3;
                            next[i] = n;
                            onChange(next);
                        }}
                    />
                ))}
            </div>
        </div>
    );
};

const Toggle = ({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) => {
    const id = useId();
    return (
        <div className="flex min-h-7 items-center justify-between gap-2">
            <label htmlFor={id} className="text-xs text-muted-foreground">
                {label}
            </label>
            <Switch id={id} checked={value} onCheckedChange={onChange} />
        </div>
    );
};

// Radix's select can't hold an empty value, which some options use for "none"
const EMPTY = '\u0000';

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
}) => {
    const id = useId();
    return (
        <div className="flex items-center gap-2">
            <Label htmlFor={id}>{label}</Label>
            <SelectRoot value={value || EMPTY} onValueChange={(v) => onChange((v === EMPTY ? '' : v) as T)}>
                <SelectTrigger id={id} size="sm" className="h-7 flex-1 text-xs">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {options.map((o) => (
                        <SelectItem key={o.value || EMPTY} value={o.value || EMPTY} className="text-xs">
                            {o.label}
                        </SelectItem>
                    ))}
                </SelectContent>
            </SelectRoot>
        </div>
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

const ColorField = ({ label, value, onChange }: { label: string; value: Vec3; onChange: (value: Vec3) => void }) => {
    const id = useId();
    return (
        <div className="flex items-center gap-2">
            <Label htmlFor={id}>{label}</Label>
            <div className="flex flex-1 items-center justify-end gap-2">
                <span className="font-mono text-xs text-muted-foreground">{toHex(value)}</span>
                <input
                    id={id}
                    type="color"
                    className="h-7 w-10 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
                    value={toHex(value)}
                    onChange={(e) => onChange(fromHex(e.target.value))}
                />
            </div>
        </div>
    );
};

type SectionProps = {
    title: string;
    icon?: ReactNode;
    /** A switch in the header; the section's fields show only while it is on. */
    enabled?: boolean;
    onEnabledChange?: (enabled: boolean) => void;
    children?: ReactNode;
};

// A titled group of fields, as old Studio's: a small uppercase header over a bordered box
const Section = ({ title, icon, enabled, onEnabledChange, children }: SectionProps) => {
    const switchable = enabled !== undefined && onEnabledChange;
    const open = !switchable || enabled;
    return (
        <section className="section space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {icon && <span className="flex items-center [&_svg]:size-3.5">{icon}</span>}
                <h3 className="flex-1 truncate">{title}</h3>
                {switchable && (
                    <Switch aria-label={`${title} enabled`} checked={enabled} onCheckedChange={onEnabledChange} />
                )}
            </div>
            {open && children && (
                <div className="space-y-2 rounded-md border border-border bg-muted/40 p-3">{children}</div>
            )}
        </section>
    );
};

export type { Vec3 };
export { ColorField, NumberField, Row, Section, Select, Slider, TextField, Toggle, Vec3Field };
