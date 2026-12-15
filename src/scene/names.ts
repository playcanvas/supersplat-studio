import { elementName } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

const KINDS: Record<string, string> = {
    splat: 'Splat',
    camera: 'Camera',
    sound: 'Sound',
    collision: 'Collision',
    volume: 'Volume',
    effect: 'Effect',
    annotation: 'Annotation'
};

type Labelled = { name?: string; node?: number; title?: string };

/**
 * What an element is called: its own name, else its node's (an annotation's title, its node usually
 * holding others), else its kind and number. Components start with no name, so naming the node
 * names what's on it, and a name of the component's own overrides it.
 *
 * @param doc - The document.
 * @param type - The element type.
 * @param index - The element.
 * @param own - Whether its own name counts; without, it's what it would be called without one, for
 * a Name field's placeholder.
 * @returns Its name.
 */
const elementLabel = (doc: ExperienceSettingsV3, type: string, index: number, own = true): string => {
    const element = (doc.elements as Record<string, Labelled[] | undefined> | undefined)?.[type]?.[index];
    const named = element && (own ? element : { ...element, name: undefined });
    const name = named && (type === 'annotation' ? (named.name ?? named.title) : elementName(doc, named));
    return name || `${KINDS[type] ?? type} ${index}`;
};

export { elementLabel };
