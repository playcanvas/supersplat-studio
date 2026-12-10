import * as Radix from '@radix-ui/react-context-menu';
import type { ComponentProps, MouseEvent, ReactElement, ReactNode } from 'react';

import { Icon } from './icon';

// The editor's popup menu (popup-menu.ts) opened by a right-click: a menu panel at the pointer,
// with the menu bar's rows. Radix's context menu underneath gives the keyboard and the closing.

type ContextMenuItem = {
    text: string;
    /** A 16px icon: a kit icon's name, or any element. */
    icon?: string | ReactNode;
    /** Shown dimmed at the row's end, as F2. */
    shortcut?: string;
    disabled?: boolean;
    /** In the error colour: it removes something. */
    destructive?: boolean;
    onSelect: () => void;
};

type ContextMenuProps = {
    /** The element the menu opens on, which takes its `data-state`. */
    children: ReactElement;
    /** Its rows; null is a separator. */
    items: (ContextMenuItem | null)[];
    /** A class for the element it opens on, merged with its own. */
    targetClassName?: string;
    onOpenChange?: (open: boolean) => void;
    /** The right-click that opens it, on the element. */
    onContextMenu?: (e: MouseEvent<HTMLElement>) => void;
    /** Where the focus goes as it closes; prevent the default to put it somewhere else. */
    onCloseAutoFocus?: ComponentProps<typeof Radix.Content>['onCloseAutoFocus'];
    className?: string;
};

/**
 * A right-click menu on an element.
 *
 * @param props - The element, the rows, and what happens as it opens and closes.
 * @returns The element, with its menu.
 */
const ContextMenu = ({
    children,
    items,
    targetClassName,
    onOpenChange,
    onContextMenu,
    onCloseAutoFocus,
    className
}: ContextMenuProps) => (
    <Radix.Root onOpenChange={onOpenChange}>
        <Radix.Trigger asChild className={targetClassName} onContextMenu={onContextMenu}>
            {children}
        </Radix.Trigger>
        <Radix.Portal>
            <Radix.Content
                className={className ? `kit-menu-panel ${className}` : 'kit-menu-panel'}
                onCloseAutoFocus={onCloseAutoFocus}
            >
                {items.map((item, i) =>
                    item ? (
                        <Radix.Item
                            key={item.text}
                            className={item.destructive ? 'kit-menu-row destructive' : 'kit-menu-row'}
                            disabled={item.disabled}
                            onSelect={item.onSelect}
                        >
                            <span className="kit-menu-row-icon">
                                {typeof item.icon === 'string' ? <Icon name={item.icon} size={16} /> : item.icon}
                            </span>
                            <span className="kit-menu-row-text">{item.text}</span>
                            {item.shortcut && <span className="kit-menu-row-postscript">{item.shortcut}</span>}
                        </Radix.Item>
                    ) : (
                        <Radix.Separator key={`separator-${i}`} className="kit-menu-separator" />
                    )
                )}
            </Radix.Content>
        </Radix.Portal>
    </Radix.Root>
);

export type { ContextMenuItem };
export { ContextMenu };
