// Looks: tone mapping and post effects, presets cameras point at by index (a camera with no
// `look` takes the first). Adding and removing them keeps the cameras' references.

import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';

import type { Scene } from './ops';

/**
 * A look's name, as Studio shows it.
 *
 * @param doc - The document.
 * @param index - The look.
 * @returns Its name, or a placeholder.
 */
const lookName = (doc: ExperienceSettingsV3, index: number) => doc.looks[index]?.name || `Look ${index}`;

// a name no look has: "Default copy", "Default copy 2"
const freeName = (doc: ExperienceSettingsV3, base: string) => {
    const names = new Set(doc.looks.map((look, i) => look.name || `Look ${i}`));
    if (!names.has(base)) return base;
    for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
};

/**
 * Adds a copy of a look after the others.
 *
 * @param scene - The document and its ids.
 * @param index - The look copied.
 * @returns The scene and the new look's index.
 */
const duplicateLook = ({ doc, ids }: Scene, index: number) => {
    const copy = { ...structuredClone(doc.looks[index]), name: freeName(doc, `${lookName(doc, index)} copy`) };
    return { scene: { doc: { ...doc, looks: [...doc.looks, copy] }, ids }, index: doc.looks.length };
};

/**
 * Removes a look, unless it is the only one. Cameras that took it take the first look; references
 * to the ones after it follow them down.
 *
 * @param scene - The document and its ids.
 * @param index - The look.
 * @returns The scene, or why it can't be done.
 */
const deleteLook = ({ doc, ids }: Scene, index: number): Scene | string => {
    if (doc.looks.length <= 1) return 'A scene keeps at least one look';
    const cameras = doc.elements?.camera?.map((camera) => {
        const look = camera.look ?? 0;
        if (look < index) return camera;
        const next = { ...camera };
        if (look === index || look - 1 === 0) delete next.look;
        else next.look = look - 1;
        return next;
    });
    return {
        doc: {
            ...doc,
            looks: doc.looks.filter((_, i) => i !== index),
            elements: cameras ? { ...doc.elements, camera: cameras } : doc.elements
        },
        ids
    };
};

/**
 * The cameras that take a look.
 *
 * @param doc - The document.
 * @param index - The look.
 * @returns Their indices.
 */
const lookCameras = (doc: ExperienceSettingsV3, index: number) =>
    (doc.elements?.camera ?? []).flatMap((camera, i) => ((camera.look ?? 0) === index ? [i] : []));

export { deleteLook, duplicateLook, lookCameras, lookName };
