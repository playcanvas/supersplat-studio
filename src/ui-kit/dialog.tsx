import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';

import { Icon } from './icon';

// The editor's settings dialog shell (settings-dialog.scss, as its export, image, video and
// publish dialogs use): a dark backdrop, a 400px panel with a 32px header of an icon in the second
// accent and an upper-case title, the content, and centred 120x30 buttons, Cancel before the
// action. What Escape and Enter do is the owner's.

type DialogProps = {
    /** A short title, shown upper-case, as the editor's. */
    title: string;
    /** A 16px icon in the second accent: a kit icon's name, or any element. */
    icon?: string | ReactNode;
    /** The buttons, Cancel first and the action last. */
    footer: ReactNode;
    className?: string;
    children?: ReactNode;
};

/**
 * A modal dialog, which takes the focus when it opens.
 *
 * @param props - Its title, icon, buttons, class and content.
 * @returns The dialog over its backdrop.
 */
const Dialog = ({ title, icon, footer, className, children }: DialogProps) => {
    const id = useId();
    const panel = useRef<HTMLDivElement>(null);
    // the focus moves into the dialog as it opens, as the editor's does
    useEffect(() => panel.current?.focus(), []);
    return (
        <div className="kit-dialog-backdrop">
            <div
                ref={panel}
                role="dialog"
                aria-modal="true"
                aria-labelledby={id}
                tabIndex={-1}
                className={className ? `kit-dialog ${className}` : 'kit-dialog'}
            >
                <div className="kit-dialog-header">
                    {icon !== undefined && (
                        <span className="kit-dialog-icon">
                            {typeof icon === 'string' ? <Icon name={icon} size={16} /> : icon}
                        </span>
                    )}
                    <h2 id={id} className="kit-dialog-title">
                        {title}
                    </h2>
                </div>
                <div className="kit-dialog-content">{children}</div>
                <div className="kit-dialog-footer">{footer}</div>
            </div>
        </div>
    );
};

export { Dialog };
