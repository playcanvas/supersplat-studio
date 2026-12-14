import { PanelHeaderButton } from '../ui-kit';

type ComponentRemoveProps = {
    /** Its name, as "Remove camera". */
    label: string;
    /** A longer explanation, shown on hover; the label when absent. */
    title?: string;
    onRemove: () => void;
};

/**
 * The button in a component's header that takes it off its node, leaving the node. Clicking it
 * doesn't fold the section.
 */
const ComponentRemove = ({ label, title, onRemove }: ComponentRemoveProps) => (
    <PanelHeaderButton
        icon="delete"
        label={label}
        title={title}
        onClick={(e) => {
            e.stopPropagation();
            onRemove();
        }}
    />
);

export { ComponentRemove };
