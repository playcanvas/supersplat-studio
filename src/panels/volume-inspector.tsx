import type { Action, ExperienceSettingsV3, TrackTarget } from '@playcanvas/supersplat-viewer/settings';

import type { Path } from '../scene/edit';
import { changeShape, VOLUME_SHAPES } from '../scene/volume';
import type { VolumeShape } from '../scene/volume';
import { ActionRow, Button, NumericInput, PanelSection, PropertyRow, SelectRow, SliderRow, TextRow } from '../ui-kit';

type Edit = (path: Path, value: unknown) => void;

/** Something a volume's "Used by" line names, for the inspector to select. */
type UsedTarget = { kind: 'animation' | 'camera' | 'annotation' | 'effect'; index: number };

type VolumeInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The volume's index in `elements.volume`. */
    index: number;
    edit: Edit;
    /** Whether Place is armed on this volume. */
    placing: boolean;
    /** Arms Place, or disarms it; absent until the scene has loaded. */
    onPlace?: () => void;
    /** Selects what a "Used by" line names. */
    onSelect: (target: UsedTarget) => void;
    onDelete: () => void;
};

const EVENT_LABELS: Record<string, string> = {
    enter: 'Camera enters',
    exit: 'Camera leaves',
    click: 'Clicked'
};

// A table entry's name, or its kind and index
const nameOf = (list: readonly { name?: string; title?: string }[] | undefined, index: number, kind: string) => {
    const entry = list?.[index];
    return entry?.name ?? entry?.title ?? `${kind} ${index}`;
};

// What a set action's target is, in words
const targetName = (doc: ExperienceSettingsV3, target: TrackTarget) => {
    if ('splat' in target) return nameOf(doc.elements?.splat, target.splat, 'Splat');
    if ('camera' in target) return nameOf(doc.elements?.camera, target.camera, 'Camera');
    if ('node' in target) return nameOf(doc.nodes, target.node, 'Node');
    if ('sound' in target) return nameOf(doc.elements?.sound, target.sound, 'Sound');
    if ('effect' in target) return nameOf(doc.elements?.effect, target.effect, 'Effect');
    return target.setting;
};

// An action in words, and what it names to select
const describe = (doc: ExperienceSettingsV3, action: Action): { text: string; target?: UsedTarget } => {
    switch (action.action) {
        case 'playAnimation':
        case 'stopAnimation':
            return {
                text: `${action.action === 'playAnimation' ? 'plays' : 'stops'} ${nameOf(doc.animations, action.animation, 'Animation')}`,
                target: { kind: 'animation', index: action.animation }
            };
        case 'setCamera':
            return {
                text: `makes ${nameOf(doc.elements?.camera, action.camera, 'Camera')} current`,
                target: { kind: 'camera', index: action.camera }
            };
        case 'selectAnnotation':
            return {
                text: `opens ${nameOf(doc.elements?.annotation, action.annotation, 'Annotation')}`,
                target: { kind: 'annotation', index: action.annotation }
            };
        case 'set': {
            const values = Object.keys(action.values).join(', ');
            const over = action.duration ? ` over ${action.duration} s` : '';
            return { text: `sets ${targetName(doc, action.target)} ${values}${over}` };
        }
        case 'playSound':
        case 'stopSound':
            return {
                text: `${action.action === 'playSound' ? 'plays' : 'stops'} ${nameOf(doc.elements?.sound, action.sound, 'Sound')}`
            };
        case 'openScene':
            return { text: `opens scene ${action.scene}` };
        case 'custom':
            return { text: `notifies the page: ${action.name}` };
        default:
            return { text: (action as { action: string }).action };
    }
};

/**
 * One volume: its name, shape and size, how far its effects fade beyond it, Place, and what it is
 * used for: what its events do, and the effects acting in it, each line selecting what it names.
 * Changing the shape converts the size, as the SuperSplat editor does. Its position and rotation
 * are its node's, moved in the viewport.
 */
const VolumeInspector = ({ doc, index, edit, placing, onPlace, onSelect, onDelete }: VolumeInspectorProps) => {
    const volume = doc.elements?.volume?.[index];
    if (!volume) return null;
    const vp = (...keys: (string | number)[]) => ['elements', 'volume', index, ...keys];
    const placeholder = `Volume ${index}`;
    const size = (key: string, label: string, value: number, onChange: (v: number) => void) => (
        <PropertyRow key={key} label={label}>
            <NumericInput
                label={label}
                value={value}
                min={0.001}
                onChange={(v) => {
                    if (v > 0) onChange(v);
                }}
            />
        </PropertyRow>
    );

    // what uses it: its events' actions, and the effects acting in it
    const used = [
        ...Object.entries(volume.on ?? {}).flatMap(([event, actions]) =>
            (actions ?? []).map((action) => {
                const { text, target } = describe(doc, action);
                return { text: `${EVENT_LABELS[event] ?? event}: ${text}`, target };
            })
        ),
        ...(doc.elements?.effect ?? []).flatMap((effect, i) =>
            effect.volume === index
                ? [
                      {
                          text: `Drives ${nameOf(doc.elements?.effect, i, 'Effect')}`,
                          target: { kind: 'effect' as const, index: i }
                      }
                  ]
                : []
        )
    ];

    return (
        <>
            <PanelSection
                title={volume.name ?? placeholder}
                icon={VOLUME_SHAPES.find((s) => s.value === volume.shape)?.icon}
            >
                <TextRow
                    label="Name"
                    value={volume.name ?? ''}
                    placeholder={placeholder}
                    onChange={(v) => edit(vp('name'), v || undefined)}
                />
                {/* its effects go with it */}
                <ActionRow>
                    <Button icon="delete" variant="destructive" onClick={onDelete}>
                        Delete
                    </Button>
                </ActionRow>
            </PanelSection>

            <PanelSection title="Shape" icon="node-box">
                <SelectRow
                    label="Shape"
                    value={volume.shape}
                    options={VOLUME_SHAPES}
                    onChange={(shape: VolumeShape) => edit(vp(), changeShape(volume, shape))}
                />
                {volume.shape === 'box' &&
                    (['X', 'Y', 'Z'] as const).map((axis, i) =>
                        size(axis, `Size ${axis}`, volume.halfExtents[i] * 2, (v) => {
                            const halfExtents: [number, number, number] = [...volume.halfExtents];
                            halfExtents[i] = v / 2;
                            edit(vp('halfExtents'), halfExtents);
                        })
                    )}
                {volume.shape !== 'box' && size('radius', 'Radius', volume.radius, (v) => edit(vp('radius'), v))}
                {volume.shape !== 'box' &&
                    volume.shape !== 'sphere' &&
                    size('height', 'Height', volume.height, (v) => edit(vp('height'), v))}
                <SliderRow
                    label="Falloff"
                    title="How far beyond the shape its effects fade to nothing, as a share of its size. Events ignore it."
                    value={volume.falloff ?? 0}
                    min={0}
                    max={1}
                    step={0.01}
                    onChange={(v) => edit(vp('falloff'), v || undefined)}
                />
                <ActionRow>
                    <Button
                        icon="place"
                        variant={placing ? 'primary' : undefined}
                        disabled={!onPlace}
                        title={
                            placing
                                ? 'Click in the view to put it there; drag out to size it. Escape leaves it as it is.'
                                : 'Put it where you click in the view, sized by dragging out'
                        }
                        onClick={onPlace}
                    >
                        {placing ? 'Placing…' : 'Place'}
                    </Button>
                </ActionRow>
            </PanelSection>

            <PanelSection title="Used by" icon="trigger">
                {used.length ? (
                    <ul className="used-by">
                        {used.map(({ text, target }, i) => (
                            <li key={i}>
                                {target ? (
                                    <button type="button" className="used-by-link" onClick={() => onSelect(target)}>
                                        {text}
                                    </button>
                                ) : (
                                    text
                                )}
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="used-by">Nothing uses it yet.</p>
                )}
            </PanelSection>
        </>
    );
};

export type { UsedTarget };
export { VolumeInspector };
