import type { ReactNode } from 'react';

import { Icon } from './icon';

// The editor's toolbar vocabulary (toolbar.scss): 38px square icon controls on a bar. A button is
// an action; tools sit in a well, one of them chosen or none; a switch chooses between two modes; a
// panel button opens a side panel and shows it's open with an accent bar. Contents are the app's.

type ToolbarProps = {
    /** Laid out down, as the editor's right toolbar, or across, as its bottom toolbar. */
    vertical?: boolean;
    /** Which side of a control its tooltip shows: away from the window's edge the bar is on. */
    tooltipSide?: 'top' | 'bottom' | 'left' | 'right';
    /** Its accessible name. */
    label: string;
    className?: string;
    children?: ReactNode;
};

/**
 * A bar of toolbar controls.
 *
 * @param props - Its direction, its tooltips' side, name, class and controls.
 * @returns The toolbar.
 */
const Toolbar = ({ vertical, tooltipSide, label, className, children }: ToolbarProps) => (
    <div
        role="toolbar"
        aria-label={label}
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
        data-tooltip-side={tooltipSide}
        className={['kit-toolbar', vertical ? 'vertical' : 'horizontal', className].filter(Boolean).join(' ')}
    >
        {children}
    </div>
);

// a kit icon by name is drawn at its own size (toolbar art is drawn on a 38px canvas), any other
// element as it is
const glyph = (icon: string | ReactNode) => (typeof icon === 'string' ? <Icon name={icon} /> : icon);

type ControlProps = {
    /** A kit icon's name, or any element. */
    icon: string | ReactNode;
    /** Its accessible name, also shown on hover unless it has a title. */
    label: string;
    /** A longer tooltip than its name, as one with its shortcut. */
    title?: string;
    onClick?: () => void;
    disabled?: boolean;
    className?: string;
};

const control = (kind: string, { icon, label, title, onClick, disabled, className }: ControlProps, on?: boolean) => (
    <button
        type="button"
        className={[kind, on && 'active', className].filter(Boolean).join(' ')}
        aria-label={label}
        aria-pressed={on === undefined ? undefined : on}
        data-tooltip={title ?? label}
        disabled={disabled}
        onClick={onClick}
    >
        {glyph(icon)}
    </button>
);

/**
 * An action on a toolbar, as Undo.
 *
 * @param props - Its icon, name and action.
 * @returns The button.
 */
const ToolbarButton = (props: ControlProps) => control('kit-toolbar-button', props);

/**
 * A well holding a set of tools, one of them chosen, or none.
 *
 * @param props - The tools.
 * @param props.children - The tools.
 * @returns The well.
 */
const ToolbarWell = ({ children }: { children?: ReactNode }) => <div className="kit-toolbar-well">{children}</div>;

/**
 * One of a set of tools in a well: the chosen one on the accent knob.
 *
 * @param props - Its icon, name, action, and whether it's the chosen one.
 * @returns The tool.
 */
const ToolbarTool = ({ active, ...props }: ControlProps & { active: boolean }) =>
    control('kit-toolbar-tool', props, active);

type SwitchOption<T extends string> = {
    value: T;
    /** A kit icon's name, or any element. */
    icon: string | ReactNode;
    /** Its accessible name, also shown on hover unless it has a title. */
    label: string;
    /** A longer tooltip than its name, as one with its shortcut. */
    title?: string;
};

type ToolbarSwitchProps<T extends string> = {
    /** The two modes, in order: across the bar, or down a vertical one. */
    options: [SwitchOption<T>, SwitchOption<T>];
    /** The chosen mode. */
    value: T;
    onChange: (value: T) => void;
    /** Its accessible name. */
    label: string;
    disabled?: boolean;
};

/**
 * Two modes as one control, as the editor's camera and editing modes are (toolbar-switch.ts): a
 * dark well with a knob that slides to the chosen mode, whose glyph is white while the other's is
 * dim. Hovering the other shows a ghost knob there and dims the chosen one. No accent, so a mode
 * reads apart from a chosen tool. It lies across the bar, or down a vertical one.
 *
 * @param props - The modes, the chosen one, what choosing does, its name, and whether it's off.
 * @returns The switch.
 */
const ToolbarSwitch = <T extends string>({ options, value, onChange, label, disabled }: ToolbarSwitchProps<T>) => (
    <div
        role="radiogroup"
        aria-label={label}
        className={['kit-toolbar-switch', options[1].value === value && 'second'].filter(Boolean).join(' ')}
    >
        <span className="kit-toolbar-switch-knob" aria-hidden="true" />
        {options.map((option) => (
            <button
                key={option.value}
                type="button"
                role="radio"
                className={['kit-toolbar-switch-option', option.value === value && 'active'].filter(Boolean).join(' ')}
                aria-label={option.label}
                aria-checked={option.value === value}
                data-tooltip={option.title ?? option.label}
                disabled={disabled}
                onClick={() => onChange(option.value)}
            >
                {glyph(option.icon)}
            </button>
        ))}
    </div>
);

/**
 * A button that opens a side panel, with a bar in the accent while it's open.
 *
 * @param props - Its icon, name, action, and whether its panel is open.
 * @returns The button.
 */
const ToolbarPanelButton = ({ active, ...props }: ControlProps & { active: boolean }) =>
    control('kit-toolbar-panel', props, active);

/**
 * A break between groups of controls.
 *
 * @returns The separator.
 */
const ToolbarSeparator = () => <span role="separator" className="kit-toolbar-separator" />;

export { Toolbar, ToolbarButton, ToolbarPanelButton, ToolbarSeparator, ToolbarSwitch, ToolbarTool, ToolbarWell };
