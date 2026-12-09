import { useState } from 'react';

import {
    Button,
    ColorInput,
    NumericInput,
    Panel,
    PanelHeader,
    PanelHeaderButton,
    PanelSection,
    PanelSectionBar,
    PropertyRow,
    SelectInput,
    TreeView,
    SliderInput,
    TextInput,
    ToggleRow,
    VectorInput
} from '.';
import type { TreeItem, Vec3 } from '.';

// The gallery's components, live, in the states that matter: a scene-panel-like panel and an
// options-panel-like one, as in the editor's screenshots

const SORT = [
    { value: 'radial', label: 'Radial' },
    { value: 'linear', label: 'Linear' },
    { value: 'none', label: 'None' }
] as const;

// a small scene for the tree: groups, splats and a volume, one of them hidden by its group
const TREE: (TreeItem & { parent?: string })[] = [
    { key: 'house', depth: 0, label: 'House', icon: 'group', branch: true },
    { key: 'walls', depth: 1, label: 'walls.ply', icon: 'node-splat', parent: 'house' },
    { key: 'roof', depth: 1, label: 'roof.ply', icon: 'node-splat', parent: 'house', dimmed: true },
    { key: 'garden', depth: 1, label: 'Garden', icon: 'group', branch: true, parent: 'house' },
    { key: 'tree', depth: 2, label: 'tree.ply', icon: 'node-splat', parent: 'garden' },
    { key: 'crop', depth: 2, label: 'Crop', icon: 'node-box', parent: 'garden', badge: 'volume' },
    { key: 'sky', depth: 0, label: 'sky.ply', icon: 'node-splat' }
];

/** The panels, with working controls. */
const GalleryComponents = () => {
    const [name, setName] = useState('tree.ply');
    const [position, setPosition] = useState<Vec3>([0, 0, 0]);
    const [rotation, setRotation] = useState<Vec3>([0, 0, 180]);
    const [scale, setScale] = useState(1);
    const [fov, setFov] = useState(85);
    const [sort, setSort] = useState<(typeof SORT)[number]['value']>('radial');
    const [bands, setBands] = useState(4);
    const [fly, setFly] = useState(true);
    const [auto, setAuto] = useState(false);
    const [color, setColor] = useState<Vec3>([0.2, 0.5, 1]);
    const [fog, setFog] = useState(true);
    const [solo, setSolo] = useState(false);
    const [selected, setSelected] = useState<string | null>('tree');
    const [closed, setClosed] = useState<Set<string>>(new Set());
    const [names, setNames] = useState<Record<string, string>>({});
    // the rows on show: under a closed group, none
    const shown = TREE.filter((item) => {
        for (let p = item.parent; p; p = TREE.find((t) => t.key === p)?.parent) if (closed.has(p)) return false;
        return true;
    }).map((item) => ({
        ...item,
        label: names[item.key] ?? item.label,
        open: item.branch ? !closed.has(item.key) : undefined,
        draggable: true,
        renamable: true,
        deletable: true
    }));

    return (
        <div className="flex flex-wrap items-start gap-4">
            <Panel island className="w-[320px]">
                <PanelHeader icon="node-splat" title="Scene Manager">
                    <PanelHeaderButton icon="plus" label="Add" />
                    <PanelHeaderButton icon="solo" label="Solo" active={solo} onClick={() => setSolo(!solo)} />
                    <PanelHeaderButton icon="import" label="Import" />
                    <PanelHeaderButton icon="new" label="New" disabled />
                </PanelHeader>
                <TreeView
                    label="Gallery scene"
                    items={shown}
                    selected={selected}
                    onSelect={setSelected}
                    onToggle={(key, open) =>
                        setClosed((set) => {
                            const next = new Set(set);
                            if (open) next.delete(key);
                            else next.add(key);
                            return next;
                        })
                    }
                    onRename={(key, name) => setNames((n) => ({ ...n, [key]: name ?? key }))}
                    onDelete={() => undefined}
                    onDrop={() => undefined}
                    className="max-h-[220px] flex-none"
                />
                <PanelSection title="Transform" icon="place">
                    <PropertyRow label="Name">
                        <TextInput value={name} onChange={setName} />
                    </PropertyRow>
                    <PropertyRow label="Position">
                        <VectorInput value={position} onChange={setPosition} />
                    </PropertyRow>
                    <PropertyRow label="Rotation">
                        <VectorInput value={rotation} onChange={setRotation} precision={1} step={1} />
                    </PropertyRow>
                    <PropertyRow label="Scale">
                        <NumericInput value={scale} onChange={setScale} min={0.001} />
                    </PropertyRow>
                    <PropertyRow label="Disabled">
                        <NumericInput value={2.5} onChange={() => undefined} disabled />
                    </PropertyRow>
                </PanelSection>
                <PanelSection title="Fog" icon="colors" enabled={fog} onEnabledChange={setFog}>
                    <PropertyRow label="Colour">
                        <ColorInput value={color} onChange={setColor} />
                    </PropertyRow>
                </PanelSection>
                <PanelSection title="Collapsed" icon="modifiers" defaultCollapsed>
                    <PropertyRow label="Hidden">
                        <NumericInput value={0} onChange={() => undefined} />
                    </PropertyRow>
                </PanelSection>
                <div className="kit-property-row flex-wrap gap-1.5 py-1">
                    <Button icon="place">Place</Button>
                    <Button icon="check" variant="primary">
                        Apply
                    </Button>
                    <Button icon="delete" variant="destructive">
                        Delete
                    </Button>
                    <Button disabled>Disabled</Button>
                </div>
            </Panel>

            <Panel island className="w-[320px] pb-2">
                <PanelHeader className="bg-kit-darker" icon="overlays" title="Preferences">
                    <PanelHeaderButton icon="reset" label="Reset to Defaults" />
                    <PanelHeaderButton icon="close" label="Close" />
                </PanelHeader>
                <PanelSectionBar title="Camera" />
                <PropertyRow label="Field of View">
                    <SliderInput value={fov} onChange={setFov} min={10} max={120} precision={0} step={1} />
                </PropertyRow>
                <PropertyRow label="Sort Mode">
                    <SelectInput value={sort} options={SORT} onChange={setSort} />
                </PropertyRow>
                <PanelSectionBar title="Viewport" />
                <PropertyRow label="SH Bands">
                    <SliderInput value={bands} onChange={setBands} min={0} max={4} precision={0} step={1} />
                </PropertyRow>
                <ToggleRow label="Fly Mode" value={fly} onChange={setFly} />
                <ToggleRow label="FOV Auto Dolly" value={auto} onChange={setAuto} />
                <ToggleRow label="Disabled" value={false} onChange={() => undefined} disabled />
            </Panel>
        </div>
    );
};

export { GalleryComponents };
