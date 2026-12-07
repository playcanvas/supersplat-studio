import { useEffect, useRef, useState } from 'react';

import { defaultKind, kindsFor, readInfo } from '../convert/queue';
import type { ConvertKind } from '../convert/queue';
import type { InputInfo } from '../convert/streamed-sog/job-persistence';
import { isStreamedSogInput } from '../convert/streamed-sog/plan';
import { formatBytes, formatCount } from '../convert/streamed-sog/progress-model';
import { splatFormat } from '../scene/new';
import { Button } from '../ui/button';

type ImportChoice = 'asis' | ConvertKind;

type ImportFile = { file: File; handle: FileSystemFileHandle | null };

type ImportDialogProps = {
    files: ImportFile[];
    /** The project's name, for what closing it means. */
    project: string;
    onImport: (choices: (ImportFile & { choice: ImportChoice })[]) => void;
    onCancel: () => void;
};

const LABELS: Record<ImportChoice, string> = { asis: 'As is', sog: 'SOG', streamed: 'Streamed SOG' };

// What a file can become: as is when the viewer reads its format, converted when splat-transform does
// (a .sog only to streamed SOG)
const choicesFor = (name: string): ImportChoice[] => [
    ...(splatFormat(name) ? (['asis'] as const) : []),
    ...(isStreamedSogInput(name) ? kindsFor(name) : [])
];

// before its header is read: a .ply converts to SOG, a format the viewer reads stays as it is
const firstChoice = (name: string): ImportChoice => {
    const choices = choicesFor(name);
    return name.toLowerCase().endsWith('.ply') || !choices.includes('asis') ? 'sog' : 'asis';
};

/**
 * Splats coming into a project: each used as is (copied into the folder), or converted to SOG or
 * streamed SOG. Converting needs the whole machine, so the project closes for it, and reopens
 * with the results.
 */
const ImportDialog = ({ files, project, onImport, onCancel }: ImportDialogProps) => {
    const usable = files.filter(({ file }) => choicesFor(file.name).length > 0);
    const skipped = files.filter(({ file }) => choicesFor(file.name).length === 0).map(({ file }) => file.name);
    const [choices, setChoices] = useState<ImportChoice[]>(() => usable.map(({ file }) => firstChoice(file.name)));
    const [infos, setInfos] = useState<(InputInfo | null)[]>(() => usable.map(() => null));
    // the choices made by hand, which a header read later doesn't change
    const touched = useRef<boolean[]>(usable.map(() => false));

    // each file's header, for its size in gaussians and a large .ply's default
    useEffect(() => {
        let cancelled = false;
        usable.forEach(({ file }, i) => {
            readInfo(file).then(
                (info) => {
                    if (cancelled) return;
                    setInfos((list) => list.map((v, j) => (j === i ? info : v)));
                    if (firstChoice(file.name) !== 'asis') {
                        setChoices((list) =>
                            list.map((c, j) => (j === i && !touched.current[j] ? defaultKind(file.name, info) : c))
                        );
                    }
                },
                () => undefined
            );
        });
        return () => {
            cancelled = true;
        };
        // the files are fixed for the dialog's life
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onCancel();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onCancel]);

    const converting = choices.some((c) => c !== 'asis');
    const choose = (i: number, choice: ImportChoice) => {
        setChoices((list) => list.map((c, j) => (j === i ? choice : c)));
        touched.current[i] = true;
    };

    return (
        <div className="dialog-backdrop">
            <div className="dialog import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title">
                <h2 id="import-title">{usable.length === 1 ? 'Import a splat' : `Import ${usable.length} splats`}</h2>
                {usable.map(({ file }, i) => {
                    const info = infos[i];
                    return (
                        <div key={`${file.name}-${i}`} className="import-row">
                            <div className="convert-line">
                                <span className="convert-name">{file.name}</span>
                                <span className="muted">
                                    {info
                                        ? `${formatBytes(info.size)} · ${formatCount(info.count)} gaussians`
                                        : formatBytes(file.size)}
                                </span>
                            </div>
                            <div className="convert-kinds" role="radiogroup" aria-label={`Import ${file.name} as`}>
                                {choicesFor(file.name).map((choice) => (
                                    <label key={choice}>
                                        <input
                                            type="radio"
                                            name={`import-${i}`}
                                            checked={choices[i] === choice}
                                            onChange={() => choose(i, choice)}
                                        />
                                        {LABELS[choice]}
                                    </label>
                                ))}
                            </div>
                        </div>
                    );
                })}
                {skipped.length > 0 && (
                    <p className="dialog-note muted">
                        {`Studio can't import ${skipped.join(', ')}: only .ply, .sog, .spz, .lcc2, .splat and .ksplat files.`}
                    </p>
                )}
                {converting && (
                    <p className="dialog-note">
                        {`Converting needs the whole machine: Studio closes ${project} to convert, and reopens it with the results. A streamed SOG of a large scene can take many minutes.`}
                    </p>
                )}
                <div className="dialog-actions">
                    <Button size="sm" variant="outline" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button
                        size="sm"
                        className="primary"
                        disabled={usable.length === 0}
                        onClick={() => onImport(usable.map((f, i) => ({ ...f, choice: choices[i] })))}
                    >
                        {converting ? 'Close and convert' : 'Import'}
                    </Button>
                </div>
            </div>
        </div>
    );
};

export type { ImportChoice, ImportFile };
export { ImportDialog };
