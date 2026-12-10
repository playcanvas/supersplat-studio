import { useEffect, useState } from 'react';

import { ACCEPTED, discardConversion, unfinishedConversions } from '../convert/queue';
import type { SavedJob } from '../convert/streamed-sog/job-persistence';
import type { RecentFolder } from '../scene/recent';
import { Button, Icon, Panel, PanelHeader, PanelSectionBar } from '../ui-kit';

type StartPageProps = {
    recent: RecentFolder[];
    onNew: () => void;
    onOpen: () => void;
    /** Makes a published scene (settings.json in any version, and its files) into a new project. */
    onImport: () => void;
    onOpenRecent: (folder: RecentFolder) => void;
    /** Takes a folder off the recent list, leaving the folder as it is. */
    onForgetRecent: (folder: RecentFolder) => void;
    onConvert: () => void;
    onResumeConversion: (saved: SavedJob) => void;
};

/**
 * The start page: what to do with experiences (new, open, recent), and with files to convert,
 * with any conversion left unfinished to resume or discard.
 *
 * @param props - The recent projects and what each action does.
 * @returns The page.
 */
const StartPage = ({
    recent,
    onNew,
    onOpen,
    onImport,
    onOpenRecent,
    onForgetRecent,
    onConvert,
    onResumeConversion
}: StartPageProps) => {
    // streamed SOGs left unfinished
    const [unfinished, setUnfinished] = useState<SavedJob[]>([]);
    useEffect(() => {
        let cancelled = false;
        unfinishedConversions().then(
            (jobs) => {
                if (!cancelled) setUnfinished(jobs);
            },
            () => undefined
        );
        return () => {
            cancelled = true;
        };
    }, []);

    const onDiscardConversion = async (saved: SavedJob) => {
        await discardConversion(saved);
        setUnfinished((jobs) => jobs.filter((job) => job.snapshot.id !== saved.snapshot.id));
    };

    return (
        <div className="welcome">
            <h1 className="welcome-title">
                <Icon name="logo" size={32} />
                SuperSplat Studio
            </h1>
            <Panel island className="start-group experience-group">
                <PanelHeader icon="node-splat" title="Experience" />
                <div className="start-body">
                    <p>A project folder: your PLY sources shown by proxies, and the experience built into build/.</p>
                    <div className="welcome-actions">
                        <Button icon="new" onClick={onNew}>
                            New…
                        </Button>
                        <Button icon="open" onClick={onOpen}>
                            Open…
                        </Button>
                        <Button
                            icon="import"
                            title="A published scene's folder (its settings.json, of any version, and its files), as a new project"
                            onClick={onImport}
                        >
                            Import…
                        </Button>
                    </div>
                </div>
                {recent.length > 0 && (
                    <div className="recent">
                        <PanelSectionBar title="Recent" />
                        {recent.map((f) => (
                            <div key={f.id} className="recent-row">
                                <button type="button" className="recent-item" onClick={() => onOpenRecent(f)}>
                                    <span>{f.name}</span>
                                    <span className="muted">{new Date(f.openedAt).toLocaleString()}</span>
                                </button>
                                <button
                                    type="button"
                                    className="recent-remove"
                                    data-tooltip={`Remove ${f.name} from the list (the folder stays)`}
                                    aria-label={`Remove ${f.name} from the recent list`}
                                    onClick={() => onForgetRecent(f)}
                                >
                                    <Icon name="close" size={16} />
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </Panel>
            <Panel island className="start-group convert-group">
                <PanelHeader icon="export" title="Convert" />
                <div className="start-body">
                    <p>{`${ACCEPTED} files, to SOG or streamed SOG.`}</p>
                    <div className="welcome-actions">
                        <Button onClick={onConvert}>Convert files…</Button>
                    </div>
                </div>
                {unfinished.length > 0 && <PanelSectionBar title="Unfinished" />}
                {unfinished.map((saved) => (
                    <div key={saved.snapshot.id} className="unfinished">
                        <span>
                            {`${saved.snapshot.input.name} → streamed SOG`}
                            <span className="muted">{` in ${saved.workingDir.name}`}</span>
                        </span>
                        <Button small onClick={() => onResumeConversion(saved)}>
                            Resume
                        </Button>
                        <Button small variant="destructive" onClick={() => onDiscardConversion(saved)}>
                            Discard
                        </Button>
                    </div>
                ))}
            </Panel>
        </div>
    );
};

/**
 * An experience's page with nothing open (reloaded, or come back to): its folder, to reopen with a
 * click, as the browser asks for permission again.
 *
 * @param props - The folder, and what each action does.
 * @param props.folder - The experience's folder.
 * @param props.onReopen - Reopens it.
 * @param props.onStart - Goes to the start page instead.
 * @returns The page.
 */
const ReopenPage = ({
    folder,
    onReopen,
    onStart
}: {
    folder: RecentFolder;
    onReopen: () => void;
    onStart: () => void;
}) => (
    <div className="reopen">
        <Panel island className="start-group">
            <PanelHeader icon="open" title={folder.name} />
            <div className="start-body">
                <p>Studio needs your permission to open this folder again.</p>
                <div className="welcome-actions">
                    <Button variant="primary" onClick={onReopen}>
                        Reopen {folder.name}
                    </Button>
                    <Button onClick={onStart}>Start page</Button>
                </div>
            </div>
        </Panel>
    </div>
);

export { ReopenPage, StartPage };
