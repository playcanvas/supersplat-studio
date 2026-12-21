import { isLocked } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3 } from '@playcanvas/supersplat-viewer/settings';
import type { ReactNode } from 'react';

import type { Keying } from '../app/use-keying';
import type { NodeTransform } from '../scene/animation';
import type { Path } from '../scene/edit';
import { nodePlaceholder } from '../scene/names';
import { lookAtCandidates } from '../scene/ops';
import { restTransform } from '../scene/transform';
import {
    ActionRow,
    Button,
    KeyButton,
    MenuButton,
    NumericInput,
    PanelSection,
    PropertyRow,
    SelectRow,
    TextRow,
    useTimeValue,
    VectorRow
} from '../ui-kit';
import type { MenuItem } from '../ui-kit';

import { ComponentRemove } from './component-remove';
import { keyMenu } from './value-events';

type Edit = (path: Path, value: unknown) => void;

type NodeInspectorProps = {
    doc: ExperienceSettingsV3;
    /** The node's index in `nodes`. */
    index: number;
    edit: Edit;
    /** Keying while the timeline previews an animation: its transform is the animation's then. */
    keying: Keying;
    /** The menu of components to add to it. */
    componentItems: (MenuItem | null)[];
    /** Makes it look at another node, or stop looking (keeping its turn). */
    onLookAt: (target: number | null) => void;
    /** What the node carries, each component's sections, after its transform. */
    children?: ReactNode;
};

const LABELS: Record<keyof NodeTransform, string> = { position: 'position', rotation: 'rotation', scale: 'scale' };

/**
 * One node: its name (with + Component in its header) and local transform, then what it carries.
 * Its parent is set in the tree, where nodes are added and deleted. Looking at another node (+
 * Component › Look at, the first in the scene until picked), its Look at section picks the node
 * and its roll, and its rotation shows
 * the turn that gives it, not edited. While the timeline
 * previews an animation, each transform value has a key diamond, and a transform the animation
 * moves shows (and edits) the animation's at the playhead: keyed with auto-key on, otherwise
 * changed until it's keyed or reverted; a roll is keyed as it changes.
 */
const NodeInspector = ({ doc, index, edit, keying, componentItems, onLookAt, children }: NodeInspectorProps) => {
    const now = useTimeValue(keying.time);
    const node = doc.nodes[index];
    if (!node) return null;

    const np = (...keys: (string | number)[]) => ['nodes', index, ...keys];
    const own = node.transform ?? {};
    const shown = keying.shownTransform(index, now);
    const transform: NodeTransform = shown ?? {
        position: own.position ?? [0, 0, 0],
        rotation: own.rotation ?? [0, 0, 0],
        scale: own.scale ?? 1
    };
    const { position, rotation, scale } = transform;
    const changed = keying.pending?.kind === 'node' && keying.pending.index === index;
    // a transform value's edit: the animation's while it moves the node, otherwise the node's own
    const setValue = <K extends keyof NodeTransform>(name: K, value: NodeTransform[K]) => {
        if (shown) keying.editTransform(index, { ...transform, [name]: value });
        else edit(np('transform', name), value);
    };
    // a camera the visitor moves isn't animated, nor the node placing it, nor the node it looks at
    const userControlled = (doc.elements?.camera ?? []).some(
        (c) => (c.node === index || doc.nodes[c.node]?.lookAt?.node === index) && !isLocked(c)
    );
    const diamond = (name: keyof NodeTransform) => {
        if (!keying.animation) return undefined;
        const state = keying.keyState({ kind: 'node', index }, name, now);
        return (
            <KeyButton
                state={state}
                label={`Key ${LABELS[name]}`}
                disabled={userControlled}
                title={
                    userControlled
                        ? 'Its camera is user controlled, so not animated: turn off User controlled under its Controls to key it'
                        : state === 'keyed'
                          ? 'Keyed here: click to remove the key'
                          : 'Key the transform here'
                }
                onClick={() =>
                    state === 'keyed' ? keying.unkeyAt({ kind: 'node', index }) : keying.keyNode(index, transform)
                }
            />
        );
    };

    const looked = node.lookAt?.node;
    // what it can look at: any node but itself and those below it
    const candidates = looked === undefined ? [] : lookAtCandidates(doc, index);
    const roll = keying.shownRoll(index, now);
    const rollState = keying.animation ? keying.keyState({ kind: 'node', index }, 'roll', now) : 'none';
    const setRoll = (v: number) =>
        keying.animation ? keying.keyRoll(index, v) : edit(np('lookAt', 'roll'), v || undefined);

    // a transform value's right-click menu: key it, or remove its key, as its diamond does
    const keyItems = (name: keyof NodeTransform) =>
        keying.animation
            ? keyMenu(
                  keying.keyState({ kind: 'node', index }, name, now) === 'keyed',
                  () => keying.keyNode(index, transform),
                  () => keying.unkeyAt({ kind: 'node', index })
              )
            : undefined;

    return (
        <>
            <PanelSection
                title={node.name ?? `Node ${index}`}
                icon="group"
                actions={
                    // its clicks aren't the header's, which fold the section (the header ignores keys aimed at it)
                    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
                    <span className="add-component" onClick={(e) => e.stopPropagation()}>
                        <MenuButton
                            label="Component"
                            look="small"
                            icon="plus"
                            title="Add a component to this node"
                            items={componentItems}
                        />
                    </span>
                }
            >
                <TextRow
                    label="Name"
                    value={node.name ?? ''}
                    placeholder={nodePlaceholder(doc, index)}
                    onChange={(v) => edit(np('name'), v || undefined)}
                />
            </PanelSection>

            <PanelSection title="Transform" icon="transform">
                <VectorRow
                    label="Position"
                    value={position}
                    adornment={diamond('position')}
                    menu={keyItems('position')}
                    onChange={(v) => setValue('position', v)}
                />
                <VectorRow
                    label="Rotation (°)"
                    title={looked === undefined ? undefined : 'Turned by Look at, below'}
                    value={
                        looked === undefined
                            ? rotation
                            : (shown?.rotation ?? restTransform(doc, index)?.rotation ?? rotation)
                    }
                    step={1}
                    disabled={looked !== undefined}
                    adornment={looked === undefined ? diamond('rotation') : undefined}
                    menu={looked === undefined ? keyItems('rotation') : undefined}
                    onChange={(v) => setValue('rotation', v)}
                />
                <PropertyRow label="Scale" adornment={diamond('scale')} menu={keyItems('scale')}>
                    <NumericInput
                        label="Scale"
                        value={scale}
                        min={0.001}
                        onChange={(v) => {
                            if (v > 0) setValue('scale', v);
                        }}
                    />
                </PropertyRow>
                {changed && (
                    <ActionRow>
                        <Button icon="key-add" onClick={() => keying.keyNode(index, transform)}>
                            Key
                        </Button>
                        <Button icon="reset" onClick={keying.revert}>
                            Revert
                        </Button>
                    </ActionRow>
                )}
            </PanelSection>

            {looked !== undefined && (
                <PanelSection
                    title="Look at"
                    icon="crosshair"
                    actions={
                        <ComponentRemove
                            label="Remove look at"
                            title="Stop looking at it, keeping the turn it has"
                            onRemove={() => onLookAt(null)}
                        />
                    }
                >
                    <SelectRow
                        label="Target"
                        title="The node it keeps facing, which a camera aims at, its focus point: any node but itself and those below it"
                        value={String(looked)}
                        options={candidates.map((i) => ({
                            value: String(i),
                            label: doc.nodes[i].name ?? nodePlaceholder(doc, i)
                        }))}
                        onChange={(v) => onLookAt(Number(v))}
                    />
                    <PropertyRow
                        label="Roll (°)"
                        title={
                            keying.animation
                                ? 'How far it turns about where it looks: a change keys it at the playhead'
                                : 'How far it turns about where it looks'
                        }
                        adornment={
                            keying.animation ? (
                                <KeyButton
                                    state={rollState}
                                    label="Key roll"
                                    disabled={userControlled}
                                    title={
                                        userControlled
                                            ? 'Its camera is user controlled, so not animated: turn off User controlled under its Controls to key it'
                                            : rollState === 'keyed'
                                              ? 'Keyed here: click to remove the key'
                                              : 'Key the roll here'
                                    }
                                    onClick={() =>
                                        rollState === 'keyed' ? keying.unkeyRoll(index) : keying.keyRoll(index, roll)
                                    }
                                />
                            ) : undefined
                        }
                        menu={
                            keying.animation
                                ? keyMenu(
                                      rollState === 'keyed',
                                      () => keying.keyRoll(index, roll),
                                      () => keying.unkeyRoll(index)
                                  )
                                : undefined
                        }
                    >
                        <NumericInput label="Roll" value={roll} precision={1} step={1} onChange={setRoll} />
                    </PropertyRow>
                </PanelSection>
            )}

            {children}
        </>
    );
};

export { NodeInspector };
