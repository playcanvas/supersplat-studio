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
    onSelect: () => void;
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

// A menu's panel: its rows, null a separator
const MenuPanel = ({ items }: { items: (MenuItem | null)[] }) => (
    <Menubar.Portal>
        <Menubar.Content className="kit-menu-panel" align="start" sideOffset={2}>
            {items.map((item, i) =>
                item ? (
                    <Menubar.Item
                        key={item.text}
                        className="kit-menu-row"
                        disabled={item.disabled}
                        data-tooltip={item.title}
                        data-tooltip-side="right"
                        onSelect={item.onSelect}
                    >
                        <span className="kit-menu-row-icon">
                            {typeof item.icon === 'string' ? <Icon name={item.icon} size={16} /> : item.icon}
                        </span>
                        <span className="kit-menu-row-text">{item.text}</span>
                        {item.shortcut && <span className="kit-menu-row-postscript">{item.shortcut}</span>}
                    </Menubar.Item>
                ) : (
                    <Menubar.Separator key={`separator-${i}`} className="kit-menu-separator" />
                )
            )}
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
};

/**
 * A button opening a menu of rows, such as "Add effect" and its types.
 *
 * @param props - Its text, icon and rows.
 * @returns The button.
 */
const MenuButton = ({ label, items, icon, title, disabled }: MenuButtonProps) => (
    <Menubar.Root className="kit-menu-button" aria-label={label}>
        <Menubar.Menu>
            <Menubar.Trigger className="kit-button" disabled={disabled} data-tooltip={title}>
                {icon && <Icon name={icon} size={14} />}
                {label}
            </Menubar.Trigger>
            <MenuPanel items={items} />
        </Menubar.Menu>
    </Menubar.Root>
);

export type { MenuItem };
export { Menu, MenuBar, MenuButton };
