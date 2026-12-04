import { useId } from 'react';
import type { ReactNode } from 'react';

type Vec3 = [number, number, number];

const Row = ({ label, children }: { label: string; children: ReactNode }) => {
    return (
        <div className="row">
            <span className="row-label">{label}</span>
            <div className="row-value">{children}</div>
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
};

// A number typed in; only finite values reach onChange
const NumberField = ({ value, onChange, step = 0.01, min, max, label }: NumberFieldProps) => {
    return (
        <input
            className="number"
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

type SliderProps = {
    label: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    onChange: (value: number) => void;
};

// A labelled range with a number beside it
const Slider = ({ label, value, min, max, step = 0.01, onChange }: SliderProps) => {
    const id = useId();
    return (
        <div className="row">
            <label className="row-label" htmlFor={id}>
                {label}
            </label>
            <div className="row-value">
                <input
                    id={id}
                    type="range"
                    min={min}
                    max={max}
                    step={step}
                    value={value}
                    onChange={(e) => onChange(e.target.valueAsNumber)}
                />
                <NumberField value={value} onChange={onChange} step={step} label={label} />
            </div>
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
        <Row label={label}>
            {value.map((v, i) => (
                <NumberField
                    key={i}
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
        </Row>
    );
};

const Toggle = ({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) => {
    const id = useId();
    return (
        <div className="row">
            <label className="row-label" htmlFor={id}>
                {label}
            </label>
            <div className="row-value">
                <input id={id} type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
            </div>
        </div>
    );
};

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
        <div className="row">
            <label className="row-label" htmlFor={id}>
                {label}
            </label>
            <div className="row-value">
                <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
                    {options.map((o) => (
                        <option key={o.value} value={o.value}>
                            {o.label}
                        </option>
                    ))}
                </select>
            </div>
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
        <div className="row">
            <label className="row-label" htmlFor={id}>
                {label}
            </label>
            <div className="row-value">
                <input id={id} type="color" value={toHex(value)} onChange={(e) => onChange(fromHex(e.target.value))} />
            </div>
        </div>
    );
};

const Section = ({ title, children }: { title: string; children: ReactNode }) => {
    return (
        <section className="section">
            <h3>{title}</h3>
            {children}
        </section>
    );
};

export type { Vec3 };
export { ColorField, NumberField, Row, Section, Select, Slider, Toggle, Vec3Field };
