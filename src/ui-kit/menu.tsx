import * as Menubar from '@radix-ui/react-menubar';
import type { ReactNode } from 'react';

import { Icon } from './icon';

// The editor's menu bar and menu panels (menu.ts, menu-panel.ts): a home label, a divider, then
// menus that open 2px below their name, with 32px rows of an icon, the text and a shortcut. Radix's
// menubar underneath gives the keyboard, and the editor's switching between open menus on hover.

type MenuItem = {
    text: string;
    /** An 18px icon: a kit icon's name, or any element. */
    icon?: string | ReactNode;
    /** Shown dimmed at the row's end, as ⌘Z. */
    shortcut?: string;
    /** A longer explanation, shown on hover. */
    title?: string;
    disabled?: boolean;
    /** What choosing it does; a row with `items` opens them instead. */
    onSelect?: () => void;
    /** Rows it opens beside it, a submenu; null is a separator. */
    items?: (MenuItem | null)[];
};

type MenuBarProps = {
    /** The app's logo and name, at the start. */
    home?: ReactNode;
    /** Its accessible name. */
    label: string;
    /** The menus, as `Menu`s. */
    menus: ReactNode;
    /** Anything after the menus. */
    children?: ReactNode;
    className?: string;
};

/**
 * A menu bar: the home label, the menus, then anything else.
 *
 * @param props - Its home label, name, menus and what follows them.
 * @returns The menu bar.
 */
const MenuBar = ({ home, label, menus, children, className }: MenuBarProps) => (
    <div className={className ? `kit-menu-bar ${className}` : 'kit-menu-bar'}>
        {home && (
            <>
                <span className="kit-menu-home">{home}</span>
                <span className="kit-menu-divider" />
            </>
        )}
        <Menubar.Root className="kit-menu-options" aria-label={label}>
            {menus}
        </Menubar.Root>
        {children}
    </div>
);

type MenuProps = {
    /** The menu's name in the bar. */
    label: string;
    /** Its rows; null is a separator. */
    items: (MenuItem | null)[];
};

// A row's icon and text, and its shortcut or, opening a submenu, an arrow
const rowContent = (item: MenuItem) => (
    <>
        <span className="kit-menu-row-icon">
            {typeof item.icon === 'string' ? <Icon name={item.icon} size={16} /> : item.icon}
        </span>
        <span className="kit-menu-row-text">{item.text}</span>
        {item.items ? (
            <span className="kit-menu-row-submenu">
                <Icon name="arrow" size={12} />
            </span>
        ) : (
            item.shortcut && <span className="kit-menu-row-postscript">{item.shortcut}</span>
        )}
    </>
);

// Rows, null a separator; a row with `items` opens them beside it
const menuRows = (items: (MenuItem | null)[]) =>
    items.map((item, i) =>
        !item ? (
            <Menubar.Separator key={`separator-${i}`} className="kit-menu-separator" />
        ) : item.items ? (
            <Menubar.Sub key={item.text}>
                <Menubar.SubTrigger className="kit-menu-row" disabled={item.disabled}>
                    {rowContent(item)}
                </Menubar.SubTrigger>
                <Menubar.Portal>
                    <Menubar.SubContent className="kit-menu-panel" alignOffset={-4}>
                        {menuRows(item.items)}
                    </Menubar.SubContent>
                </Menubar.Portal>
            </Menubar.Sub>
        ) : (
            <Menubar.Item
                key={item.text}
                className="kit-menu-row"
                disabled={item.disabled}
                data-tooltip={item.title}
                data-tooltip-side="right"
                onSelect={item.onSelect}
            >
                {rowContent(item)}
            </Menubar.Item>
        )
    );

// A menu's panel: its rows, null a separator
const MenuPanel = ({ items }: { items: (MenuItem | null)[] }) => (
    <Menubar.Portal>
        <Menubar.Content className="kit-menu-panel" align="start" sideOffset={2}>
            {menuRows(items)}
        </Menubar.Content>
    </Menubar.Portal>
);

/**
 * A menu in a menu bar.
 *
 * @param props - Its name and rows.
 * @returns The menu.
 */
const Menu = ({ label, items }: MenuProps) => (
    <Menubar.Menu>
        <Menubar.Trigger className="kit-menu-option">{label}</Menubar.Trigger>
        <MenuPanel items={items} />
    </Menubar.Menu>
);

type MenuButtonProps = MenuProps & {
    /** The button's icon: a kit icon's name. */
    icon?: string;
    /** A longer explanation, shown on hover. */
    title?: string;
    disabled?: boolean;
    /** `button` (default), `small` for a header bar, or `icon`: a header bar's icon button, named by its label. */
    look?: 'button' | 'small' | 'icon';
};

const TRIGGER_CLASSES = { button: 'kit-button', small: 'kit-button small', icon: 'kit-panel-header-button' };

/**
 * A button opening a menu of rows, such as "Add effect" and its types.
 *
 * @param props - Its text, icon, rows and look.
 * @returns The button.
 */
const MenuButton = ({ label, items, icon, title, disabled, look = 'button' }: MenuButtonProps) => (
    <Menubar.Root className="kit-menu-button" aria-label={label}>
        <Menubar.Menu>
            <Menubar.Trigger
                className={TRIGGER_CLASSES[look]}
                disabled={disabled}
                aria-label={look === 'icon' ? label : undefined}
                data-tooltip={title ?? (look === 'icon' ? label : undefined)}
                data-tooltip-side={look === 'button' ? undefined : 'top'}
            >
                {icon && <Icon name={icon} size={look === 'icon' ? 16 : 14} />}
                {look !== 'icon' && label}
            </Menubar.Trigger>
            <MenuPanel items={items} />
        </Menubar.Menu>
    </Menubar.Root>
);

export type { MenuItem };
export { Menu, MenuBar, MenuButton };
