import type { Selection } from '../scene/ops';
import { Icon } from '../ui-kit';

/** What a component's grip carries, for the Scene Manager's rows to read. */
const COMPONENT_DRAG_TYPE = 'application/x-studio-component';

type ComponentGripProps = {
    /** The component it drags. */
    target: Selection;
    /** Its drag started (what it is) or ended (null), for drops on nodes and the timeline. */
    onDragChange: (target: Selection | null) => void;
};

/**
 * The handle in a component's header that drags it: onto a node in the Scene Manager to move it
 * there, or onto the timeline (a splat sequence, as a clip). Clicking it doesn't fold the section.
 */
const ComponentGrip = ({ target, onDragChange }: ComponentGripProps) => (
    // a drag handle, not a control: dragging is all it does
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
    <span
        className="component-grip"
        title="Drag onto a node in the Scene Manager to move it there, or onto the timeline"
        draggable
        onClick={(e) => e.stopPropagation()}
        onDragStart={(e) => {
            e.stopPropagation();
            e.dataTransfer.setData(COMPONENT_DRAG_TYPE, JSON.stringify(target));
            e.dataTransfer.effectAllowed = 'move';
            onDragChange(target);
        }}
        onDragEnd={() => onDragChange(null)}
    >
        <Icon name="grip" size={14} />
    </span>
);

export { COMPONENT_DRAG_TYPE, ComponentGrip };
