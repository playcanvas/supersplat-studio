import { createContext, useContext, useId } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { RowClipboard } from './clipboard';
import type { ClipboardField } from './clipboard';
import type { ContextMenuItem } from './context-menu';

// The editor's property rows (property-row.ts): a label that flexes, then a control column of a
// fixed width per panel, so every control in a panel starts at the same x. A row's control learns
// the row's id and label from context, for its label to point at it and for its accessible name

type RowContextValue = { id: string; label: string } | null;

const RowContext = createContext<RowContextValue>(null);

/**
 * The row a control sits in, if any: its id (for the control) and its label.
 *
 * @returns The row's id and label, or null outside a row.
 */
const useRow = () => useContext(RowContext);

type PropertyRowProps = {
    label: string;
    /** The label's tooltip, also on the whole row height. */
    title?: string;
    /** The control column's width for this row; panels usually set `--kit-row-control-width` instead. */
    controlWidth?: number;
    /** Its value, for the right-click menu that copies and pastes it. */
    clipboard?: ClipboardField;
    /** Beside the control, at the label's end, such as a KeyButton. */
    adornment?: ReactNode;
    /** More rows for its right-click menu, after Copy and Paste: a value's Key, Remove key, Change when…. */
    menu?: (ContextMenuItem | null)[];
    className?: string;
    children?: ReactNode;
};

/**
 * A label and its control.
 *
 * @param props - The label, its tooltip, the control column's width, its clipboard, an adornment and the control.
 * @returns The row.
 */
const PropertyRow = ({
    label,
    title,
    controlWidth,
    clipboard,
    adornment,
    menu,
    className,
    children
}: PropertyRowProps) => {
    const id = useId();
    const style = controlWidth ? ({ '--kit-row-control-width': `${controlWidth}px` } as CSSProperties) : undefined;
    return (
        <RowContext.Provider value={{ id, label }}>
            <RowClipboard label={label} field={clipboard} extra={menu}>
                <div className={className ? `kit-property-row ${className}` : 'kit-property-row'} style={style}>
                    <label
                        className="kit-property-row-label"
                        htmlFor={id}
                        data-tooltip={title}
                        data-tooltip-side="left"
                    >
                        {label}
                    </label>
                    {adornment && <span className="kit-property-row-adornment">{adornment}</span>}
                    <div className="kit-property-row-control">{children}</div>
                </div>
            </RowClipboard>
        </RowContext.Provider>
    );
};

/**
 * Actions with no label, such as buttons, spanning the row.
 *
 * @param props - The actions.
 * @param props.children - The actions.
 * @returns The row.
 */
const ActionRow = ({ children }: { children?: ReactNode }) => (
    <div className="kit-property-row actions">{children}</div>
);

export { ActionRow, PropertyRow, RowContext, useRow };
