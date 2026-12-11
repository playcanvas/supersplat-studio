import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactElement, RefObject } from 'react';

import { ContextMenu } from './context-menu';
import type { ContextMenuItem } from './context-menu';

// The editor's clipboard menu (clipboard-menu.ts): a right-click on a row copies or pastes its
// value, and on a section's header all its rows' values, as JSON on the system clipboard. A row
// copies its bare value; a section `{label: value}`. A row pastes a bare value, or its own label's
// value out of a copied section; a section pastes any of its rows' labels. A paste that doesn't
// fit, or a clipboard the browser won't give, flashes the target red. A section's paste goes
// through `ClipboardBatch`, so its owner can make it one undo step.

/** A value a row can copy and paste. */
type ClipboardField = {
    get: () => unknown;
    /** The value a pasted one stands for, or undefined when it doesn't fit. */
    parse: (value: unknown) => unknown;
    set: (value: never) => void;
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * A number, clamped into its range.
 *
 * @param value - Its value now.
 * @param set - Sets it.
 * @param min - Its least value.
 * @param max - Its greatest value.
 * @returns The field.
 */
const numberField = (value: number, set: (v: number) => void, min = -Infinity, max = Infinity): ClipboardField => ({
    get: () => value,
    parse: (v) => (finite(v) ? Math.min(max, Math.max(min, v)) : undefined),
    set
});

/**
 * A fixed-length list of numbers, as a position.
 *
 * @param value - Its value now.
 * @param set - Sets it.
 * @returns The field.
 */
const vectorField = <T extends number[]>(value: T, set: (v: T) => void): ClipboardField => ({
    get: () => value,
    parse: (v) => (Array.isArray(v) && v.length === value.length && v.every(finite) ? v : undefined),
    set
});

/**
 * On or off.
 *
 * @param value - Its value now.
 * @param set - Sets it.
 * @returns The field.
 */
const booleanField = (value: boolean, set: (v: boolean) => void): ClipboardField => ({
    get: () => value,
    parse: (v) => (typeof v === 'boolean' ? v : undefined),
    set
});

/**
 * A colour, its components 0..1; it also pastes `#rrggbb`.
 *
 * @param value - Its value now.
 * @param set - Sets it.
 * @returns The field.
 */
const colorField = <T extends number[]>(value: T, set: (v: T) => void): ClipboardField => ({
    get: () => value,
    parse: (v) => {
        if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) {
            return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
        }
        return Array.isArray(v) && v.length === 3 && v.every((c) => finite(c) && c >= 0 && c <= 1) ? v : undefined;
    },
    set
});

/**
 * One of a set of strings, as a select's.
 *
 * @param value - Its value now.
 * @param set - Sets it.
 * @param values - The strings it may be.
 * @returns The field.
 */
const choiceField = <T extends string>(value: T, set: (v: T) => void, values: readonly T[]): ClipboardField => ({
    get: () => value,
    parse: (v) => (values.includes(v as T) ? v : undefined),
    set
});

/**
 * Any text.
 *
 * @param value - Its value now.
 * @param set - Sets it.
 * @returns The field.
 */
const textField = (value: string, set: (v: string) => void): ClipboardField => ({
    get: () => value,
    parse: (v) => (typeof v === 'string' ? v : undefined),
    set
});

/** How a section's paste is applied: `apply` sets each field, all as one change. */
const ClipboardBatch = createContext<(apply: () => void) => void>((apply) => apply());

/** A section's rows, by label, for the section to copy and paste them together. */
type Registry = Map<string, RefObject<ClipboardField>>;
const SectionFields = createContext<Registry | null>(null);

// numbers to six decimals, as the editor writes them
const tidy = (_: string, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(6)) : v);

const read = async () => {
    const text = await navigator.clipboard.readText();
    try {
        return JSON.parse(text) as unknown;
    } catch {
        // a bare string: a colour's #rrggbb, or text
        return text.trim();
    }
};

const flash = (el: Element | null) => {
    if (!el) return;
    el.classList.remove('kit-clipboard-invalid');
    // restart the animation
    void (el as HTMLElement).offsetWidth;
    el.classList.add('kit-clipboard-invalid');
    setTimeout(() => el.classList.remove('kit-clipboard-invalid'), 400);
};

type MenuProps = {
    children: ReactElement;
    copy: () => unknown;
    /** Applies a pasted value; false when it doesn't fit. */
    paste: (value: unknown) => boolean;
    /** More rows after Copy and Paste, such as a value's Key and Change when…. */
    extra?: (ContextMenuItem | null)[];
};

const ClipboardMenu = ({ children, copy, paste, extra }: MenuProps) => {
    const target = useRef<Element | null>(null);
    return (
        <ContextMenu
            targetClassName="kit-clipboard-target"
            onContextMenu={(e) => {
                target.current = e.currentTarget;
            }}
            items={[
                {
                    text: 'Copy',
                    icon: 'copy',
                    onSelect: () => {
                        const el = target.current;
                        navigator.clipboard.writeText(JSON.stringify(copy(), tidy)).catch(() => flash(el));
                    }
                },
                {
                    text: 'Paste',
                    icon: 'paste',
                    onSelect: () => {
                        const el = target.current;
                        read().then(
                            (value) => {
                                if (!paste(value)) flash(el);
                            },
                            () => flash(el)
                        );
                    }
                },
                ...(extra?.length ? [null, ...extra] : [])
            ]}
            className="kit-clipboard-menu"
        >
            {children}
        </ContextMenu>
    );
};

type RowClipboardProps = {
    /** The row's label, its key in a section's copy. */
    label: string;
    /** The row's value, or undefined for a row with none. */
    field: ClipboardField | undefined;
    /** More rows for its menu, after Copy and Paste. */
    extra?: (ContextMenuItem | null)[];
    children: ReactElement;
};

/**
 * A row's clipboard: the row joins its section's, and opens its own menu on a right-click.
 *
 * @param props - The row's label and value, and the row.
 * @returns The row, in its menu.
 */
const RowClipboard = ({ label, field, extra, children }: RowClipboardProps) => {
    const section = useContext(SectionFields);
    const ref = useRef<ClipboardField | null>(field ?? null);
    useEffect(() => {
        ref.current = field ?? null;
    });
    const has = !!field;
    useEffect(() => {
        if (!section || !has) return;
        const entry = ref as RefObject<ClipboardField>;
        section.set(label, entry);
        return () => {
            if (section.get(label) === entry) section.delete(label);
        };
    }, [section, label, has]);
    if (!field) {
        return extra?.length ? (
            <ContextMenu items={extra} className="kit-clipboard-menu">
                {children}
            </ContextMenu>
        ) : (
            children
        );
    }
    return (
        <ClipboardMenu
            extra={extra}
            copy={() => ref.current?.get()}
            paste={(value) => {
                const own = ref.current;
                if (!own) return false;
                let parsed = own.parse(value);
                if (parsed === undefined && value && typeof value === 'object' && label in value) {
                    parsed = own.parse((value as Record<string, unknown>)[label]);
                }
                if (parsed === undefined) return false;
                own.set(parsed as never);
                return true;
            }}
        >
            {children}
        </ClipboardMenu>
    );
};

/**
 * A section's rows, for a `SectionFields` provider around them and a `SectionClipboard` on its
 * header.
 *
 * @returns The registry the rows join.
 */
const useSectionFields = () => useState<Registry>(() => new Map())[0];

/**
 * A section header's clipboard: all the section's rows at once.
 *
 * @param props - The section's rows, and the header.
 * @param props.registry - The section's rows.
 * @param props.children - The header.
 * @returns The header, in its menu.
 */
const SectionClipboard = ({ registry, children }: { registry: Registry; children: ReactElement }) => {
    const batch = useContext(ClipboardBatch);
    return (
        <ClipboardMenu
            copy={() => Object.fromEntries([...registry].map(([k, f]) => [k, f.current.get()]))}
            paste={(value) => {
                if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
                const parsed = Object.entries(value)
                    .filter(([k]) => registry.has(k))
                    .map(([k, v]) => {
                        const field = registry.get(k)!.current;
                        return [field, field.parse(v)] as const;
                    });
                if (!parsed.length || parsed.some(([, v]) => v === undefined)) return false;
                batch(() => parsed.forEach(([f, v]) => f.set(v as never)));
                return true;
            }}
        >
            {children}
        </ClipboardMenu>
    );
};

export type { ClipboardField };
export {
    booleanField,
    choiceField,
    ClipboardBatch,
    colorField,
    numberField,
    SectionFields,
    textField,
    RowClipboard,
    SectionClipboard,
    useSectionFields,
    vectorField
};
