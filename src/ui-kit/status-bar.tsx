import type { ReactNode } from 'react';

// The editor's status bar (status-bar.ts): a 32px bar under everything, with full-height
// upper-case buttons, and items pushed to its end by a spacer

/**
 * The status bar.
 *
 * @param props - Its contents.
 * @param props.children - Its contents.
 * @param props.className - A class for it.
 * @returns The bar.
 */
const StatusBar = ({ children, className }: { children?: ReactNode; className?: string }) => (
    <div className={className ? `kit-status-bar ${className}` : 'kit-status-bar'}>{children}</div>
);

type StatusButtonProps = {
    children: ReactNode;
    onClick?: () => void;
    /** On: white on the accent, as the editor's open panel toggles. */
    active?: boolean;
    disabled?: boolean;
    title?: string;
    className?: string;
};

/**
 * A button in the status bar.
 *
 * @param props - Its text, action, state and tooltip.
 * @returns The button.
 */
const StatusButton = ({ children, onClick, active, disabled, title, className }: StatusButtonProps) => (
    <button
        type="button"
        className={['kit-status-button', active && 'active', className].filter(Boolean).join(' ')}
        disabled={disabled}
        data-tooltip={title}
        data-tooltip-side="top"
        onClick={onClick}
    >
        {children}
    </button>
);

/**
 * Pushes what follows it to the bar's end.
 *
 * @returns The spacer.
 */
const StatusSpacer = () => <span className="kit-status-spacer" />;

export { StatusBar, StatusButton, StatusSpacer };
