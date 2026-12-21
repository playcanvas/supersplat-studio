import { useState } from 'react';

import {
    ActionRow,
    Button,
    ColorInput,
    Dialog,
    Icon,
    Menu,
    MenuBar,
    NumericInput,
    OrderList,
    Panel,
    PanelHeader,
    PanelHeaderButton,
    PanelSection,
    PanelSectionBar,
    ProgressBar,
    PropertyRow,
    Resizable,
    SelectInput,
    TreeView,
    SliderInput,
    StatusBar,
    StatusButton,
    StatusSpacer,
    TextInput,
    Toggle,
    ToggleRow,
    Toolbar,
    ToolbarButton,
    ToolbarPanelButton,
    ToolbarSeparator,
    ToolbarSwitch,
    ToolbarTool,
    ToolbarWell,
    Tooltips,
    VectorInput,
    numberField,
    vectorField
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
    { key: 'crop', depth: 2, label: 'Crop', icon: 'volume', parent: 'garden', badge: 'volume' },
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
    const [hidden, setHidden] = useState<Set<string>>(new Set(['sky']));
    const [names, setNames] = useState<Record<string, string>>({});
    const [tool, setTool] = useState<'select' | 'brush' | null>('select');
    const [camera, setCamera] = useState<'orbit' | 'fly'>('orbit');
    const [panel, setPanel] = useState<'overlays' | 'colors' | null>('colors');
    const [needed, setNeeded] = useState(true);
    const [dialog, setDialog] = useState(false);
    // layers in an order, each with two switches
    const [layers, setLayers] = useState([
        { key: 'sky', label: 'Sky', on: true, solo: false },
        { key: 'house', label: 'House', on: true, solo: true },
        { key: 'garden', label: 'Garden', on: false, solo: false }
    ]);
    const [layer, setLayer] = useState<string | null>('house');
    const changeLayer = (key: string, change: Partial<(typeof layers)[number]>) =>
        setLayers((list) => list.map((l) => (l.key === key ? { ...l, ...change } : l)));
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
        deletable: true,
        visible: !hidden.has(item.key)
    }));

    return (
        <div className="flex flex-col gap-4">
            <Tooltips />
            <MenuBar
                className="rounded-kit-island"
                label="Gallery"
                home={
                    <>
                        <Icon name="logo" />
                        SuperSplat Studio
                    </>
                }
                menus={
                    <>
                        <Menu
                            label="File"
                            items={[
                                { text: 'New…', icon: 'new', onSelect: () => undefined },
                                { text: 'Open…', icon: 'open', onSelect: () => undefined },
                                null,
                                { text: 'Close', icon: 'close', disabled: true, onSelect: () => undefined }
                            ]}
                        />
                        <Menu
                            label="Edit"
                            items={[
                                { text: 'Undo', icon: 'edit-undo', shortcut: '⌘Z', onSelect: () => undefined },
                                { text: 'Redo', icon: 'edit-redo', shortcut: '⇧⌘Z', onSelect: () => undefined }
                            ]}
                        />
                    </>
                }
            />
            <div className="flex items-start gap-4">
                <Toolbar label="Gallery tools" className="rounded-kit-island">
                    <ToolbarButton icon="undo" label="Undo" />
                    <ToolbarButton icon="redo" label="Redo" disabled />
                    <ToolbarSeparator />
                    <ToolbarWell>
                        <ToolbarTool
                            icon="select-box"
                            label="Box"
                            active={tool === 'select'}
                            onClick={() => setTool(tool === 'select' ? null : 'select')}
                        />
                        <ToolbarTool
                            icon="select-brush"
                            label="Brush"
                            active={tool === 'brush'}
                            onClick={() => setTool(tool === 'brush' ? null : 'brush')}
                        />
                    </ToolbarWell>
                    <ToolbarSeparator />
                    <ToolbarButton icon="camera-frame-selection" label="Frame" />
                    <ToolbarSwitch
                        label="Camera"
                        options={[
                            { value: 'orbit', icon: 'orbit-camera', label: 'Orbit' },
                            { value: 'fly', icon: 'fly-camera', label: 'Fly' }
                        ]}
                        value={camera}
                        onChange={setCamera}
                    />
                </Toolbar>
                <Toolbar vertical label="Gallery panels" className="rounded-kit-island">
                    <ToolbarPanelButton
                        icon="overlays"
                        label="Overlays"
                        active={panel === 'overlays'}
                        onClick={() => setPanel(panel === 'overlays' ? null : 'overlays')}
                    />
                    <ToolbarSeparator />
                    <ToolbarSwitch
                        label="Camera"
                        options={[
                            { value: 'orbit', icon: 'orbit-camera', label: 'Orbit' },
                            { value: 'fly', icon: 'fly-camera', label: 'Fly' }
                        ]}
                        value={camera}
                        onChange={setCamera}
                    />
                    <ToolbarSeparator />
                    <ToolbarPanelButton
                        icon="colors"
                        label="Colours"
                        active={panel === 'colors'}
                        onClick={() => setPanel(panel === 'colors' ? null : 'colors')}
                    />
                </Toolbar>
            </div>
            <div className="flex w-[480px] flex-col gap-2">
                <ProgressBar value={0.4} label="Under way" />
                <ProgressBar value={null} label="How far isn't known" />
                <div>
                    <Button onClick={() => setDialog(true)}>Show a dialog</Button>
                </div>
            </div>
            {dialog && (
                <Dialog
                    title="Discard"
                    icon="reset"
                    footer={
                        <>
                            <Button onClick={() => setDialog(false)}>Cancel</Button>
                            <Button variant="destructive" onClick={() => setDialog(false)}>
                                Discard
                            </Button>
                        </>
                    }
                >
                    <p className="kit-dialog-message">Discard the changes to garden?</p>
                    <p className="kit-dialog-note">
                        settings.json goes back to how it was when you opened the project.
                    </p>
                </Dialog>
            )}
            {/* a column and a dock its user sizes, by the edge facing the space between */}
            <div className="flex h-[240px] w-[640px] overflow-hidden rounded-kit-island bg-kit-darkest">
                <Resizable edge="right" defaultSize={200} min={120} max={360} label="Resize the column">
                    <Panel className="p-3">Drag my right edge</Panel>
                </Resizable>
                <div className="flex min-w-0 flex-1 flex-col justify-end">
                    <Resizable edge="top" defaultSize={90} min={48} max={200} label="Resize the dock">
                        <Panel className="p-3">Drag my top edge</Panel>
                    </Resizable>
                </div>
            </div>
            <StatusBar className="rounded-kit-island">
                <span className="px-2">Saved</span>
                <StatusSpacer />
                <StatusButton active={needed} onClick={() => setNeeded(!needed)}>
                    {needed ? 'Build 2' : 'Build'}
                </StatusButton>
            </StatusBar>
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
                        onVisible={(key, visible) =>
                            setHidden((h) => {
                                const next = new Set(h);
                                if (visible) next.delete(key);
                                else next.add(key);
                                return next;
                            })
                        }
                        onDrop={() => undefined}
                        menu={[{ text: 'New group', icon: 'plus', onSelect: () => undefined }]}
                        className="max-h-[220px] flex-none"
                    />
                    <PanelSection title="Transform" icon="place">
                        <PropertyRow label="Name">
                            <TextInput value={name} onChange={setName} />
                        </PropertyRow>
                        <PropertyRow label="Position" clipboard={vectorField(position, setPosition)}>
                            <VectorInput value={position} onChange={setPosition} />
                        </PropertyRow>
                        <PropertyRow label="Rotation">
                            <VectorInput value={rotation} onChange={setRotation} precision={1} step={1} />
                        </PropertyRow>
                        <PropertyRow
                            label="Scale"
                            title="Right-click to copy or paste"
                            clipboard={numberField(scale, setScale, 0.001)}
                        >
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
                    <ActionRow>
                        <Button icon="place">Place</Button>
                        <Button icon="check" variant="primary">
                            Apply
                        </Button>
                        <Button icon="delete" variant="destructive">
                            Delete
                        </Button>
                        <Button disabled>Disabled</Button>
                    </ActionRow>
                </Panel>

                <Panel island className="w-[320px]">
                    <PanelSection title="Layers" icon="group">
                        <OrderList
                            label="Layers"
                            columns={[{ label: 'Shown' }, { label: 'Solo', title: 'Only this one shows' }]}
                            selected={layer}
                            onSelect={setLayer}
                            onMove={(from, to) =>
                                setLayers((list) => {
                                    const next = list.slice();
                                    next.splice(to, 0, ...next.splice(from, 1));
                                    return next;
                                })
                            }
                            rows={layers.map((l) => ({
                                key: l.key,
                                label: l.label,
                                icon: 'node-splat',
                                tone: !l.on && l.solo ? 'warning' : undefined,
                                cells: [
                                    <Toggle
                                        key="on"
                                        label={`${l.label} shown`}
                                        value={l.on}
                                        onChange={(on) => changeLayer(l.key, { on })}
                                    />,
                                    <Toggle
                                        key="solo"
                                        label={`${l.label} solo`}
                                        value={l.solo}
                                        onChange={(solo) => changeLayer(l.key, { solo })}
                                    />
                                ]
                            }))}
                        />
                    </PanelSection>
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
        </div>
    );
};

export { GalleryComponents };
