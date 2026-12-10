// The key diamond beside an animatable value, as Blender's and Unreal's: hollow while the value
// isn't animated, outlined in the key colour while it is, filled while it's keyed at the playhead,
// and filled in the accent while it's been changed without being keyed (the change goes on the
// next scrub). What a click does is the owner's.

type KeyState = 'none' | 'animated' | 'keyed' | 'changed';

const TITLES: Record<KeyState, string> = {
    none: 'Not animated',
    animated: 'Animated',
    keyed: 'Keyed here',
    changed: 'Changed, not keyed'
};

type KeyButtonProps = {
    state: KeyState;
    onClick: () => void;
    /** Its accessible name, as "Key Position"; its state's name when not given. */
    label?: string;
    /** Its tooltip, as what a click does; its state's name when not given. */
    title?: string;
    disabled?: boolean;
};

/**
 * A key diamond in one of its four states.
 *
 * @param props - Its state, its action, its name and tooltip.
 * @returns The button.
 */
const KeyButton = ({ state, onClick, label, title, disabled }: KeyButtonProps) => (
    <button
        type="button"
        className={`kit-key-button ${state}`}
        aria-label={label ?? TITLES[state]}
        data-tooltip={title ?? TITLES[state]}
        disabled={disabled}
        onClick={(e) => {
            // a row it sits in mustn't take the click as its own
            e.stopPropagation();
            onClick();
        }}
    >
        <span className="kit-key-glyph" />
    </button>
);

export { KeyButton };
export type { KeyState };
