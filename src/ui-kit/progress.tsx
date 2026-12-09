// The editor's progress bar (progress.scss): 12px, rounded, its track pulsing while it works, filled
// in the accent. A native progress element underneath, so it reads as one

type ProgressBarProps = {
    /** How far it is, 0 to 1, or null when that isn't known. */
    value: number | null;
    /** Its accessible name. */
    label: string;
    className?: string;
};

/**
 * A progress bar.
 *
 * @param props - How far it is, its name and a class.
 * @returns The bar.
 */
const ProgressBar = ({ value, label, className }: ProgressBarProps) => (
    <progress
        className={className ? `kit-progress ${className}` : 'kit-progress'}
        value={value ?? undefined}
        max={1}
        aria-label={label}
    />
);

export { ProgressBar };
