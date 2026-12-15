// The effect types Studio offers, as the viewer runs them (`effects/registry.ts` there): one per
// type, in the order menus list them.

import type { Effect } from '@playcanvas/supersplat-viewer/settings';

type EffectType = Effect['type'];

/** The types, with their icons and what each does. */
const EFFECT_TYPES: { value: EffectType; label: string; icon: string; title: string }[] = [
    { value: 'hide', label: 'Hide', icon: 'hidden', title: 'Hides the gaussians in the volume' },
    {
        value: 'wind',
        label: 'Wind',
        icon: 'modifier-wind',
        title: 'Sways the gaussians in the volume, more toward its top, and rocks them as leaves'
    },
    {
        value: 'move',
        label: 'Move',
        icon: 'move',
        title: 'Carries the gaussians in the volume as its pivot moves from where it rests: key the pivot on the timeline'
    }
];

export type { EffectType };
export { EFFECT_TYPES };
