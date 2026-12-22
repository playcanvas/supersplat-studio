import { useEffect, useRef, useState } from 'react';

import type { LogEntry } from '../app/use-log';
import type { Shown, Tool } from '../editor/editor';
import type { SplatBuild } from '../scene/studio-file';
import {
    Panel,
    PanelHeader,
    StatusBar,
    StatusButton,
    StatusSpacer,
    Toolbar,
    ToolbarButton,
    ToolbarSeparator,
    ToolbarSwitch,
    ToolbarTool,
    ToolbarWell,
    ToggleRow
} from '../ui-kit';

type EditToolbarProps = {
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
    /** The tool chosen, or none; choosing it again puts it down. */
    tool: Tool | null;
    onTool: (tool: Tool) => void;
    /** How the view moves, and what switches it. */
    cameraMode: 'orbit' | 'fly';
    onCameraMode: (mode: 'orbit' | 'fly') => void;
    canPlay: boolean;
    onPlay: () => void;
    /** What the view shows, by kind, and what changes it. */
    shown: Shown;
    onShown: (shown: Shown) => void;
    /** Whether the view shows the scene with no widgets, and what switches it. */
    preview: boolean;
    onPreview: (preview: boolean) => void;
};

// the kinds the view shows or hides, in the Show panel's order
const SHOWN: { key: keyof Shown; label: string }[] = [
    { key: 'splats', label: 'Splats' },
    { key: 'cameras', label: 'Cameras' },
    { key: 'paths', label: 'Camera paths' },
    { key: 'volumes', label: 'Volumes' },
    { key: 'sounds', label: 'Sounds' },
    { key: 'annotations', label: 'Annotations' },
    { key: 'grid', label: 'Grid' }
];

// Show: what the view shows, by kind, in a panel over the button that stays open while toggling,
// as Blender's viewport visibility; a press elsewhere closes it
const ShowButton = ({ shown, onShown, disabled }: { shown: Shown; onShown: (shown: Shown) => void; disabled: boolean }) => {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: PointerEvent) => {
            if (!box.current?.contains(e.target as Node)) setOpen(false);
        };
        window.addEventListener('pointerdown', close, true);
        return () => window.removeEventListener('pointerdown', close, true);
    }, [open]);
    const hiding = SHOWN.some(({ key }) => !shown[key]);
    return (
        <span ref={box} className="show-button">
            <ToolbarTool
                icon="overlays"
                label="Show"
                title="What the view shows"
                className="show"
                active={open || hiding}
                disabled={disabled}
                onClick={() => setOpen(!open)}
            />
            {open && !disabled && (
                <Panel island className="show-panel">
                    <PanelHeader icon="overlays" title="Show" />
                    {SHOWN.map(({ key, label }) => (
                        <ToggleRow key={key} label={label} value={shown[key]} onChange={(v) => onShown({ ...shown, [key]: v })} />
                    ))}
                </Panel>
            )}
        </span>
    );
};

/**
 * The tools, floating at the foot of the viewport as the editor's bottom toolbar: undo and redo,
 * move, rotate, scale and place, orbit or fly, what the view shows, preview, and play.
 *
 * @param props - What can be done, the tool chosen, and what each does.
 * @returns The toolbar.
 */
const EditToolbar = ({
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    tool,
    onTool,
    cameraMode,
    onCameraMode,
    canPlay,
    onPlay,
    shown,
    onShown,
    preview,
    onPreview
}: EditToolbarProps) => (
    <Toolbar label="Tools" tooltipSide="top" className="bottom-toolbar">
        <ToolbarButton icon="undo" label="Undo" title="Undo (⌘Z)" disabled={!canUndo} onClick={onUndo} />
        <ToolbarButton icon="redo" label="Redo" title="Redo (⇧⌘Z)" disabled={!canRedo} onClick={onRedo} />
        <ToolbarSeparator />
        <ToolbarWell>
            <ToolbarTool
                icon="move"
                label="Move"
                title="Move (1)"
                active={tool === 'translate'}
                onClick={() => onTool('translate')}
            />
            <ToolbarTool
                icon="rotate"
                label="Rotate"
                title="Rotate (2)"
                active={tool === 'rotate'}
                onClick={() => onTool('rotate')}
            />
            <ToolbarTool
                icon="scale"
                label="Scale"
                title="Scale (3)"
                active={tool === 'scale'}
                onClick={() => onTool('scale')}
            />
            <ToolbarTool
                icon="place"
                label="Place"
                title="Place: put the selection on the splats where you press, a volume sized as you drag out (4)"
                active={tool === 'place'}
                onClick={() => onTool('place')}
            />
        </ToolbarWell>
        <ToolbarSeparator />
        <ToolbarSwitch
            label="Camera"
            options={[
                { value: 'orbit', icon: 'orbit-camera', label: 'Orbit', title: 'Orbit (V)' },
                { value: 'fly', icon: 'fly-camera', label: 'Fly', title: 'Fly: W A S D, Q E (V)' }
            ]}
            value={cameraMode}
            onChange={onCameraMode}
        />
        <ShowButton shown={shown} onShown={onShown} disabled={preview} />
        <ToolbarTool
            icon="rendering"
            label="Preview"
            title={preview ? 'Show the editing widgets (P)' : 'Preview: the scene as a visitor sees it, with no widgets (P)'}
            className="preview"
            active={preview}
            onClick={() => onPreview(!preview)}
        />
        <ToolbarSeparator />
        <ToolbarButton
            icon="play"
            label="Play"
            title="Play the experience as a visitor gets it, full screen"
            className="play"
            disabled={!canPlay}
            onClick={onPlay}
        />
    </Toolbar>
);

type ProjectStatusProps = {
    /** Making a proxy, in words, while it goes. */
    proxying: string | null;
    /** The first splat is loading, to give the scene its start camera. */
    awaitingStart: boolean;
    /** Why the document is invalid, so isn't written. */
    error: string | null;
    /** Changes not yet written. */
    dirty: boolean;
    /** The sources the document uses, and those whose splats need building. */
    sources: SplatBuild[];
    unbuilt: SplatBuild[];
    /** Whether the generated collision needs generating. */
    collisionDirty: boolean;
    onBuild: () => void;
    /** Whether the timeline is open, and what opens and closes it. */
    timeline: boolean;
    onTimeline: () => void;
    /** Whether the events are open in its place, and what opens and closes them. */
    events: boolean;
    onEvents: () => void;
    /** Whether the log is open in its place, and what opens and closes it. */
    log: boolean;
    onLog: () => void;
    /** What Studio has said that hasn't been read, and the latest of it to show (null while the log is open). */
    unread: LogEntry[];
    notice: LogEntry | null;
};

/**
 * The status bar under an open project: the timeline's and the events' buttons (one shows at a
 * time, in the dock under the viewport), whether it's saved, and Build.
 *
 * @param props - The project's state, the timeline, and Build.
 * @returns The status bar.
 */
const ProjectStatus = ({
    proxying,
    awaitingStart,
    error,
    dirty,
    sources,
    unbuilt,
    collisionDirty,
    onBuild,
    timeline,
    onTimeline,
    events,
    onEvents,
    log,
    onLog,
    unread,
    notice
}: ProjectStatusProps) => (
    <StatusBar>
        <StatusButton active={timeline} title="Show or hide the timeline (T)" onClick={onTimeline}>
            Timeline
        </StatusButton>
        <StatusButton
            className="events-tab"
            active={events}
            title="Every event in the experience and what it does"
            onClick={onEvents}
        >
            Events
        </StatusButton>
        <StatusButton
            className="log-tab"
            active={log}
            title="What Studio has said: what it built, what it couldn’t do and why, and errors"
            onClick={onLog}
        >
            Log
            {unread.length > 0 && (
                <span className={unread.some((entry) => entry.error) ? 'log-count error' : 'log-count'}>
                    {unread.length}
                </span>
            )}
        </StatusButton>
        <span
            className={error && !awaitingStart ? 'status invalid' : 'status valid'}
            data-tooltip={error ?? undefined}
            data-tooltip-side="top"
        >
            {proxying
                ? `${proxying}…`
                : awaitingStart
                  ? 'Loading the splat…'
                  : error
                    ? `Invalid, not saved: ${error}`
                    : dirty
                      ? 'Saving…'
                      : 'Saved'}
        </span>
        {notice && (
            <button
                type="button"
                className={notice.error ? 'status-message error' : 'status-message'}
                data-tooltip={notice.text}
                data-tooltip-side="top"
                onClick={onLog}
            >
                {notice.text}
            </button>
        )}
        <StatusSpacer />
        <StatusButton
            className="build"
            active={unbuilt.length > 0 || collisionDirty}
            disabled={(!sources.length && !collisionDirty) || !!proxying}
            title={
                unbuilt.length
                      ? `Compress ${unbuilt.map((r) => r.source.name).join(', ')} into the build folder${collisionDirty ? ', then generate the collision from them' : ''}`
                      : collisionDirty
                        ? 'Generate the collision into the build folder'
                        : 'Check the sources, and build any that have changed'
            }
            onClick={onBuild}
        >
            {unbuilt.length + Number(collisionDirty) ? `Build ${unbuilt.length + Number(collisionDirty)}` : 'Build'}
        </StatusButton>
    </StatusBar>
);

export { EditToolbar, ProjectStatus };
