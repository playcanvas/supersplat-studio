import { formatBytes } from '../convert/streamed-sog/progress-model';
import { Button, Dialog } from '../ui-kit';

/**
 * Asks before closing a project whose latest changes are invalid, so weren't written.
 *
 * @param props - The project's name, why its document is invalid, and what each answer does.
 * @param props.name - The project's name.
 * @param props.error - Why its document is invalid.
 * @param props.onCancel - Keeps it open.
 * @param props.onClose - Closes it, losing the invalid changes.
 * @returns The dialog.
 */
const CloseDialog = ({
    name,
    error,
    onCancel,
    onClose
}: {
    name: string;
    error: string | null;
    onCancel: () => void;
    onClose: () => void;
}) => (
    <Dialog
        className="dialog"
        title="Close"
        icon="close"
        footer={
            <>
                <Button onClick={onCancel}>Cancel</Button>
                <Button variant="primary" onClick={onClose}>
                    Close
                </Button>
            </>
        }
    >
        <p className="kit-dialog-message">{"Close with changes that aren't saved?"}</p>
        <p className="kit-dialog-note">
            {`Your latest changes aren't valid, so ${name}/settings.json has the version before them.`}
        </p>
        <p className="kit-dialog-error">{error}</p>
    </Dialog>
);

/**
 * Asks before Discard, naming the files it removes.
 *
 * @param props - The project's name, whether it's new, the files, and what each answer does.
 * @param props.name - The project's name.
 * @param props.isNew - A new experience, whose settings.json Discard removes.
 * @param props.files - The files Studio put in the folder, with their sizes.
 * @param props.onCancel - Keeps the changes.
 * @param props.onDiscard - Discards them.
 * @returns The dialog.
 */
const DiscardDialog = ({
    name,
    isNew,
    files,
    onCancel,
    onDiscard
}: {
    name: string;
    isNew: boolean;
    files: { name: string; bytes: number }[];
    onCancel: () => void;
    onDiscard: () => void;
}) => (
    <Dialog
        className="dialog"
        title="Discard"
        icon="reset"
        footer={
            <>
                <Button onClick={onCancel}>Cancel</Button>
                <Button variant="destructive" onClick={onDiscard}>
                    Discard
                </Button>
            </>
        }
    >
        <p className="kit-dialog-message">{`Discard the changes to ${name}?`}</p>
        <p className="kit-dialog-note">
            {isNew
                ? 'This experience is new: discarding removes its settings.json, and the project closes.'
                : 'settings.json goes back to how it was when you opened the project, and the undo history goes.'}
        </p>
        {files.length > 0 && (
            <>
                <p className="kit-dialog-note">These files, which Studio put in the folder, are removed:</p>
                <ul className="discard-files">
                    {files.map((f) => (
                        <li key={f.name}>
                            {f.name}
                            <span className="muted">{` ${formatBytes(f.bytes)}`}</span>
                        </li>
                    ))}
                </ul>
            </>
        )}
    </Dialog>
);

/**
 * The second step of Import, once the scene's folder is chosen: a folder for the new project
 * (the browser asks for each folder from a click of its own).
 *
 * @param props - The scene's name, and what each answer does.
 * @param props.name - The published scene's folder name.
 * @param props.onCancel - Gives up the import.
 * @param props.onChoose - Asks for the project's folder.
 * @returns The dialog.
 */
const ImportDialog = ({ name, onCancel, onChoose }: { name: string; onCancel: () => void; onChoose: () => void }) => (
    <Dialog
        className="dialog"
        title="Import"
        icon="import"
        footer={
            <>
                <Button onClick={onCancel}>Cancel</Button>
                <Button variant="primary" onClick={onChoose}>
                    Choose folder…
                </Button>
            </>
        }
    >
        <p className="kit-dialog-message">{`Choose a folder for ${name}'s project`}</p>
        <p className="kit-dialog-note">
            Studio copies the scene&apos;s files into the project and leaves the original as it is. Older settings are
            brought up to date as the scene loads.
        </p>
    </Dialog>
);

export { CloseDialog, DiscardDialog, ImportDialog };
