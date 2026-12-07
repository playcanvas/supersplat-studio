import { useCallback, useEffect, useState } from 'react';

import type { OpenScene } from '../scene/load';
import { createExperience, inspectFolder, pickSplat } from '../scene/new';
import type { FolderContents } from '../scene/new';
import { Button } from '../ui/button';

type NewExperienceDialogProps = {
    onCreate: (scene: OpenScene) => void;
    /** The chosen folder is an experience already: open it instead. */
    onOpenExisting: (folder: FileSystemDirectoryHandle) => void;
    onCancel: () => void;
    /** A splat chosen already, as from a finished conversion. */
    initialSplat?: FileSystemFileHandle;
};

const aborted = (err: unknown) => (err as Error).name === 'AbortError';

/**
 * Starts a new experience from a splat and a folder to keep it in. A splat file is copied into
 * the folder; a folder that has a splat already can use its own.
 */
const NewExperienceDialog = ({ onCreate, onOpenExisting, onCancel, initialSplat }: NewExperienceDialogProps) => {
    const [splat, setSplat] = useState<FileSystemFileHandle | null>(initialSplat ?? null);
    const [folder, setFolder] = useState<FileSystemDirectoryHandle | null>(null);
    const [contents, setContents] = useState<FolderContents | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const chooseSplat = async () => {
        setError(null);
        try {
            const picked = await pickSplat();
            if (picked) setSplat(picked);
        } catch (err) {
            setError((err as Error).message);
        }
    };

    const takeFolder = useCallback(async (handle: FileSystemDirectoryHandle) => {
        setError(null);
        try {
            setContents(await inspectFolder(handle));
            setFolder(handle);
        } catch (err) {
            setError(`Studio couldn't read ${handle.name}: ${(err as Error).message}`);
        }
    }, []);

    const chooseFolder = async () => {
        try {
            await takeFolder(await window.showDirectoryPicker({ mode: 'readwrite' }));
        } catch (err) {
            if (!aborted(err)) setError((err as Error).message);
        }
    };

    const create = async () => {
        if (!folder) return;
        setBusy(true);
        setError(null);
        try {
            onCreate(await createExperience(folder, splat));
        } catch (err) {
            setError((err as Error).message);
            setBusy(false);
        }
    };

    // Escape cancels
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !busy) onCancel();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [busy, onCancel]);

    // development: choose without the pickers, as the browser tests do
    useEffect(() => {
        if (!import.meta.env.DEV) return;
        const hooks = window as unknown as Record<string, unknown>;
        hooks.studioNewDialog = { splat: setSplat, folder: takeFolder };
        return () => {
            delete hooks.studioNewDialog;
        };
    }, [takeFolder]);

    const folderSplat = !splat && contents?.splat ? contents.splat : null;
    const canCreate = !!folder && !contents?.hasSettings && (!!splat || !!folderSplat) && !busy;

    return (
        <div className="dialog-backdrop">
            <div className="dialog new-dialog" role="dialog" aria-modal="true" aria-labelledby="new-title">
                <h2 id="new-title">New experience</h2>
                <p className="muted">A splat, and a folder to keep the experience in.</p>

                <div className="new-step">
                    <span className="new-label">Splat</span>
                    <span className="new-value">
                        {splat ? (
                            <>
                                {splat.name}
                                <span className="muted"> — copied into the folder</span>
                            </>
                        ) : folderSplat ? (
                            <>
                                {folderSplat}
                                <span className="muted"> — already in the folder</span>
                            </>
                        ) : (
                            <span className="muted">None chosen</span>
                        )}
                    </span>
                    <Button size="sm" variant="outline" disabled={busy} onClick={chooseSplat}>
                        Choose…
                    </Button>
                </div>
                <p className="new-hint muted">
                    .ply, .sog, .spz or .lcc2. A streamed SOG must be in the folder already.
                </p>

                <div className="new-step">
                    <span className="new-label">Folder</span>
                    <span className="new-value">
                        {folder ? folder.name : <span className="muted">None chosen</span>}
                    </span>
                    <Button size="sm" variant="outline" disabled={busy} onClick={chooseFolder}>
                        Choose…
                    </Button>
                </div>
                {folder && contents?.hasSettings && (
                    <p className="dialog-note">
                        {`${folder.name} already holds an experience (it has a settings.json). `}
                        <Button
                            size="sm"
                            variant="link"
                            className="link h-auto p-0"
                            onClick={() => onOpenExisting(folder)}
                        >
                            Open it instead
                        </Button>
                    </p>
                )}
                {folder && splat && contents?.splat && !contents.hasSettings && (
                    <p className="dialog-note muted">
                        {`${folder.name} has ${contents.splat} already; the chosen splat is used instead.`}
                    </p>
                )}

                {error && <p className="dialog-error">{error}</p>}

                <div className="dialog-actions">
                    <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button size="sm" className="primary" disabled={!canCreate} onClick={create}>
                        {busy ? (splat ? 'Copying…' : 'Creating…') : 'Create'}
                    </Button>
                </div>
            </div>
        </div>
    );
};

export { NewExperienceDialog };
