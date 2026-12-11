// What a description names, as a selection by id: an animation, a node, or an element.

import type { ActionTarget } from './events';
import type { Scene, Selection } from './ops';

/**
 * The selection for something an action names, or null when it's gone.
 *
 * @param scene - The document and its ids.
 * @param target - What the action names.
 * @returns The selection.
 */
const selectionOf = ({ ids }: Scene, target: ActionTarget): Selection | null => {
    if (target.kind === 'animation') {
        const id = ids.animations[target.index]?.id;
        return id ? { kind: 'animation', id } : null;
    }
    if (target.kind === 'node') {
        const id = ids.nodes[target.index];
        return id ? { kind: 'node', id } : null;
    }
    const id = ids.elements[target.kind]?.[target.index];
    return id ? { kind: 'element', type: target.kind, id } : null;
};

export { selectionOf };
