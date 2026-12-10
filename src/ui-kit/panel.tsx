import { useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';

import { SectionClipboard, SectionFields, useSectionFields } from './clipboard';
import { Icon } from './icon';
import { Toggle } from './inputs';

// The editor's panel vocabulary (panel.scss, panel-section.ts): a panel, its 32px header bar with
// an accent icon, an upper-case title and icon buttons, and collapsible sections of rows

type PanelProps = {
    /** Rounded and clipped, as the editor's floating panels; otherwise square, to fill a column. */
    island?: boolean;
    className?: string;
    children?: ReactNode;
};

/**
 * A panel: the body colour, the kit's font and text colour.
 *
 * @param props - Whether it's an island, a class, and its contents.
 * @returns The panel.
 */
const Panel = ({ island, className, children }: PanelProps) => (
    <div className={['kit-panel', island && 'island', className].filter(Boolean).join(' ')}>{children}</div>
);

type PanelHeaderProps = {
    /** A 16px icon in the accent: a kit icon's name, or any element. */
    icon?: string | ReactNode;
    title: ReactNode;
    /** Buttons at the header's end. */
    children?: ReactNode;
    className?: string;
};

const headerIcon = (icon: string | ReactNode) =>
    icon === undefined || icon === null ? null : (
        <span className="kit-panel-header-icon">
            {typeof icon === 'string' ? <Icon name={icon} size={16} /> : icon}
        </span>
    );

/**
 * A panel's title bar.
 *
 * @param props - Its icon, title and buttons.
 * @returns The header.
 */
const PanelHeader = ({ icon, title, children, className }: PanelHeaderProps) => (
    <div className={className ? `kit-panel-header ${className}` : 'kit-panel-header'}>
        {headerIcon(icon)}
        <span className="kit-panel-header-label">{title}</span>
        {children}
    </div>
);

type PanelHeaderButtonProps = {
    /** A kit icon's name, or any element. */
    icon: string | ReactNode;
    /** Its accessible name, also shown on hover unless it has a title. */
    label: string;
    /** A longer tooltip than its name. */
    title?: string;
    onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
    /** Toggled on, as the editor's Solo. */
    active?: boolean;
    disabled?: boolean;
};

/**
 * An icon button in a header bar.
 *
 * @param props - Its icon, name, action and state.
 * @returns The button.
 */
const PanelHeaderButton = ({ icon, label, title, onClick, active, disabled }: PanelHeaderButtonProps) => (
    <button
        type="button"
        className={active ? 'kit-panel-header-button active' : 'kit-panel-header-button'}
        data-tooltip={title ?? label}
        data-tooltip-side="top"
        aria-label={label}
        aria-pressed={active === undefined ? undefined : active}
        disabled={disabled}
        onClick={onClick}
    >
        {typeof icon === 'string' ? <Icon name={icon} size={16} /> : icon}
    </button>
);

type PanelSectionProps = {
    title: ReactNode;
    /** A 16px icon in the accent: a kit icon's name, or any element. */
    icon?: string | ReactNode;
    /** Starts collapsed, when it manages its own state. */
    defaultCollapsed?: boolean;
    /** Collapsed, when its owner manages the state. */
    collapsed?: boolean;
    onCollapsedChange?: (collapsed: boolean) => void;
    /**
     * A switch in the header bar, for a section that can be turned on and off; its rows show only
     * while it's on.
     */
    enabled?: boolean;
    onEnabledChange?: (enabled: boolean) => void;
    /** Buttons in the header bar, before the chevron. */
    actions?: ReactNode;
    className?: string;
    children?: ReactNode;
};

/**
 * A collapsible section of a panel: a header bar (clicked, or Enter or Space, to collapse it) over
 * its rows.
 *
 * @param props - Its title, icon, collapsed state, optional switch and rows.
 * @returns The section.
 */
const PanelSection = ({
    title,
    icon,
    defaultCollapsed = false,
    collapsed,
    onCollapsedChange,
    enabled,
    onEnabledChange,
    actions,
    className,
    children
}: PanelSectionProps) => {
    const [own, setOwn] = useState(defaultCollapsed);
    const isCollapsed = collapsed ?? own;
    const switchable = enabled !== undefined && !!onEnabledChange;
    const toggle = () => {
        setOwn(!isCollapsed);
        onCollapsedChange?.(!isCollapsed);
    };
    const onKey = (e: KeyboardEvent) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggle();
        }
    };
    // collapsed rows stay, hidden, so the header's copy has them
    const showRows = (!switchable || enabled) && children;
    const registry = useSectionFields();
    return (
        <section className={['kit-panel-section', isCollapsed && 'collapsed', className].filter(Boolean).join(' ')}>
            <SectionClipboard registry={registry}>
                <div
                    className="kit-panel-header"
                    role="button"
                    tabIndex={0}
                    aria-expanded={!isCollapsed}
                    onClick={toggle}
                    onKeyDown={onKey}
                >
                    {headerIcon(icon)}
                    <span className="kit-panel-header-label">{title}</span>
                    {actions}
                    {switchable && (
                        // the switch acts alone: it stops its own clicks, and the header ignores keys aimed at it
                        <span className="kit-panel-section-switch">
                            <Toggle
                                value={enabled}
                                label={`${typeof title === 'string' ? title : 'Section'} enabled`}
                                onChange={onEnabledChange}
                            />
                        </span>
                    )}
                    <span className="kit-panel-section-chevron">
                        <Icon name="arrow" size={12} />
                    </span>
                </div>
            </SectionClipboard>
            {showRows && (
                <SectionFields.Provider value={registry}>
                    <div className="kit-panel-section-content">{children}</div>
                </SectionFields.Provider>
            )}
        </section>
    );
};

/**
 * A plain bar over rows, not collapsible: the editor's options-panel sections.
 *
 * @param props - Its title.
 * @returns The bar.
 */
const PanelSectionBar = ({ title }: { title: ReactNode }) => <div className="kit-panel-section-bar">{title}</div>;

export { Panel, PanelHeader, PanelHeaderButton, PanelSection, PanelSectionBar };
