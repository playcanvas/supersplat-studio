import type { Tool } from '../editor/editor';
import type { SourceRecord } from '../scene/project';
import {
    StatusBar,
    StatusButton,
    StatusSpacer,
    Toolbar,
    ToolbarButton,
    ToolbarSeparator,
    ToolbarTool,
    ToolbarWell
} from '../ui-kit';

type EditToolbarProps = {
    canUndo: boolean;
    canRedo: boolean;
    onUndo: () => void;
    onRedo: () => void;
    tool: Tool;
    onTool: (tool: Tool) => void;
    canPlay: boolean;
    onPlay: () => void;
    /** Whether the volumes' outlines show, and what shows or hides them. */
    showVolumes: boolean;
    onShowVolumes: (show: boolean) => void;
    /** Whether the view shows the scene with no widgets, and what switches it. */
    preview: boolean;
    onPreview: (preview: boolean) => void;
};

/**
 * The tools, floating at the foot of the viewport as the editor's bottom toolbar: undo and redo,
 * move and rotate, the volumes' outlines, preview, and play.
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
    canPlay,
    onPlay,
    showVolumes,
    onShowVolumes,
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
                title="Move (W)"
                active={tool === 'translate'}
                onClick={() => onTool('translate')}
            />
            <ToolbarTool
                icon="rotate"
                label="Rotate"
                title="Rotate (E)"
                active={tool === 'rotate'}
                onClick={() => onTool('rotate')}
            />
        </ToolbarWell>
        <ToolbarSeparator />
        <ToolbarTool
            icon="volume"
            label="Volumes"
            title={showVolumes ? 'Hide the volumes’ outlines' : 'Show the volumes’ outlines'}
            className="show-volumes"
            active={showVolumes}
            disabled={preview}
            onClick={() => onShowVolumes(!showVolumes)}
        />
        <ToolbarTool
            icon="shown"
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
    sources: SourceRecord[];
    unbuilt: SourceRecord[];
    onBuild: () => void;
    /** Whether the timeline is open, and what opens and closes it. */
    timeline: boolean;
    onTimeline: () => void;
    /** Whether the events are open in its place, and what opens and closes them. */
    events: boolean;
    onEvents: () => void;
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
    onBuild,
    timeline,
    onTimeline,
    events,
    onEvents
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
        <StatusSpacer />
        <StatusButton
            className="build"
            active={unbuilt.length > 0}
            disabled={!sources.length || !!proxying}
            title={
                unbuilt.length
                    ? `Compress ${unbuilt.map((r) => r.name).join(', ')} into the build folder`
                    : 'Check the sources, and build any that have changed'
            }
            onClick={onBuild}
        >
            {unbuilt.length ? `Build ${unbuilt.length}` : 'Build'}
        </StatusButton>
    </StatusBar>
);

export { EditToolbar, ProjectStatus };
