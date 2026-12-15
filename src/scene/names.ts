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
 * What an element is called: its own name, else its node's (an annotation's title), else its kind
 * and number (an annotation's from 1, as its hotspot shows). Components start with no name, so naming the node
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
    // an annotation by the number its hotspot shows
    return name || `${KINDS[type] ?? type} ${type === 'annotation' ? index + 1 : index}`;
};

/**
 * What a node is called when it has no name: an annotation's node what its annotation is, the
 * rest by their number.
 *
 * @param doc - The document.
 * @param index - The node.
 * @returns Its name.
 */
const nodePlaceholder = (doc: ExperienceSettingsV3, index: number): string => {
    const annotation = doc.elements?.annotation?.findIndex((a) => a.node === index) ?? -1;
    return annotation >= 0 ? elementLabel(doc, 'annotation', annotation) : `Node ${index}`;
};

export { elementLabel, nodePlaceholder };
