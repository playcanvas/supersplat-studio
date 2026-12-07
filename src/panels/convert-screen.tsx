import { useSyncExternalStore } from 'react';

import { ACCEPTED, kindsFor, queue } from '../convert/queue';
import type { ConvertItem } from '../convert/queue';
import { formatBytes, formatCount, formatDuration } from '../convert/streamed-sog/progress-model';
import { Button } from '../ui/button';

type ConvertScreenProps = {
    /** Starts an experience from a finished conversion. */
    onMakeExperience: (item: ConvertItem) => void;
    onError: (message: string) => void;
    /** The project these conversions came from, which reopens with them; null when none. */
    returnTo: string | null;
};

const INPUT_TYPES = [
    {
        description: 'Gaussian splats',
        accept: { 'application/octet-stream': ['.ply', '.sog', '.spz', '.splat', '.ksplat'] }
    }
];

const KIND_LABEL = { sog: 'SOG', streamed: 'Streamed SOG' };

// "about 11 min left", from when it should finish
const timeLeft = (item: ConvertItem) => {
    if (item.finishAt === null) return null;
    const ms = Math.max(0, item.finishAt - performance.now());
    return ms < 60_000 ? 'under a minute left' : `about ${Math.round(ms / 60_000)} min left`;
};

const elapsed = (item: ConvertItem) =>
    item.startedAt === null ? '' : formatDuration(performance.now() - item.startedAt);

const describeFile = (item: ConvertItem) =>
    item.info ? `${formatBytes(item.info.size)} · ${formatCount(item.info.count)} gaussians` : 'Reading…';

/**
 * Converting splat files, with no project open: each to SOG, or to streamed SOG (detail levels
 * that load progressively), into one folder. They run one at a time with the whole machine; a
 * streamed SOG can be paused and resumed, even after a reload.
 */
const ConvertScreen = ({ onMakeExperience, onError, returnTo }: ConvertScreenProps) => {
    const { items, folder, running } = useSyncExternalStore(queue.subscribe, queue.getState);
    const waiting = items.filter((item) => item.status === 'waiting');
    const reading = waiting.some((item) => !item.info);
    const paused = items.some((item) => item.status === 'paused');
    const finished = items.length > 0 && items.every((item) => ['done', 'failed', 'cancelled'].includes(item.status));

    const chooseFiles = async () => {
        try {
            const handles = await window.showOpenFilePicker({ multiple: true, types: INPUT_TYPES });
            const files = await Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })));
            const { skipped } = queue.add(files);
            if (skipped.length) onError(`Studio can't convert ${skipped.join(', ')}: only ${ACCEPTED} files`);
        } catch (err) {
            if ((err as Error).name !== 'AbortError') onError((err as Error).message);
        }
    };

    const chooseFolder = async () => {
        try {
            queue.setFolder(await window.showDirectoryPicker({ mode: 'readwrite' }));
        } catch (err) {
            if ((err as Error).name !== 'AbortError') onError((err as Error).message);
        }
    };

    const row = (item: ConvertItem) => {
        const name = (
            <span className="convert-name">
                {item.file.name}
                <span className="muted">{` → ${KIND_LABEL[item.kind]}`}</span>
            </span>
        );
        switch (item.status) {
            case 'waiting':
                return (
                    <>
                        <div className="convert-line">
                            <span className="convert-name">{item.file.name}</span>
                            <span className="muted">{describeFile(item)}</span>
                            <Button
                                size="sm"
                                variant="link"
                                className="link h-auto p-0"
                                title="Remove"
                                onClick={() => queue.remove(item.id)}
                            >
                                Remove
                            </Button>
                        </div>
                        <div className="convert-kinds" role="radiogroup" aria-label={`Convert ${item.file.name} to`}>
                            {kindsFor(item.file.name).map((kind) => (
                                <label key={kind}>
                                    <input
                                        type="radio"
                                        name={`kind-${item.id}`}
                                        checked={item.kind === kind}
                                        disabled={!item.info}
                                        onChange={() => queue.setKind(item.id, kind)}
                                    />
                                    {KIND_LABEL[kind]}
                                </label>
                            ))}
                        </div>
                    </>
                );
            case 'running':
                return (
                    <>
                        <div className="convert-line">{name}</div>
                        <progress
                            className="convert-progress"
                            value={item.fraction ?? undefined}
                            max={1}
                            aria-label={`${item.file.name} progress`}
                        />
                        <div className="convert-line">
                            <span className="convert-activity">
                                {item.activity}
                                {item.fraction !== null && ` · ${Math.round(item.fraction * 100)}%`}
                            </span>
                            <span className="muted">{timeLeft(item) ?? elapsed(item)}</span>
                            <span className="convert-buttons">
                                {item.kind === 'streamed' && (
                                    <Button size="sm" variant="outline" onClick={() => queue.pause()}>
                                        Pause
                                    </Button>
                                )}
                                <Button size="sm" variant="outline" onClick={() => queue.cancel(item.id)}>
                                    Cancel
                                </Button>
                            </span>
                        </div>
                    </>
                );
            case 'paused':
                return (
                    <div className="convert-line">
                        {name}
                        {/* the step that was running starts again */}
                        <span className="muted">Paused: it carries on from the last finished step</span>
                        <span className="convert-buttons">
                            <Button size="sm" variant="outline" disabled={running} onClick={() => void queue.start()}>
                                Resume
                            </Button>
                            <Button size="sm" variant="outline" onClick={() => queue.cancel(item.id)}>
                                Cancel
                            </Button>
                        </span>
                    </div>
                );
            case 'done':
                return (
                    <div className="convert-line">
                        <span className="convert-name">
                            {'✓ '}
                            {item.result?.path}
                        </span>
                        <span className="muted">
                            {item.result && `${formatBytes(item.result.bytes)} · ${formatDuration(item.result.ms)}`}
                        </span>
                        <span className="convert-buttons">
                            <Button size="sm" variant="outline" onClick={() => onMakeExperience(item)}>
                                Make an experience
                            </Button>
                        </span>
                    </div>
                );
            case 'failed':
                return (
                    <div className="convert-line">
                        {name}
                        <span className="convert-error">{item.error}</span>
                        <span className="convert-buttons">
                            <Button
                                size="sm"
                                variant="link"
                                className="link h-auto p-0"
                                onClick={() => queue.remove(item.id)}
                            >
                                Remove
                            </Button>
                        </span>
                    </div>
                );
            case 'cancelled':
                return (
                    <div className="convert-line">
                        {name}
                        <span className="muted">Cancelled</span>
                        <span className="convert-buttons">
                            <Button
                                size="sm"
                                variant="link"
                                className="link h-auto p-0"
                                onClick={() => queue.remove(item.id)}
                            >
                                Remove
                            </Button>
                        </span>
                    </div>
                );
        }
    };

    return (
        <div className="convert">
            <h1>Convert</h1>
            {returnTo && (
                <p className="convert-return">
                    {running
                        ? `When these finish, ${returnTo} reopens with them.`
                        : `${returnTo} reopens with what has finished: use Back to ${returnTo}. A paused one can be resumed later from the start screen.`}
                </p>
            )}
            {items.length === 0 ? (
                <div className="convert-drop">
                    <p>
                        Drop splat files here, or{' '}
                        <Button size="sm" variant="outline" onClick={chooseFiles}>
                            Choose files…
                        </Button>
                    </p>
                    <p className="muted">
                        {`${ACCEPTED}. Each becomes a SOG, one compact file, or a streamed SOG, detail levels that load progressively: best for large scenes.`}
                    </p>
                </div>
            ) : (
                <ul className="convert-list">
                    {items.map((item) => (
                        <li key={item.id} className={`convert-item ${item.status}`}>
                            {row(item)}
                        </li>
                    ))}
                </ul>
            )}

            {waiting.length > 0 && (
                <div className="convert-footer">
                    <span className="new-label">Save to</span>
                    <span className="new-value">
                        {folder ? folder.name : <span className="muted">None chosen</span>}
                    </span>
                    <Button size="sm" variant="outline" disabled={running} onClick={chooseFolder}>
                        {folder ? 'Change…' : 'Choose…'}
                    </Button>
                    <span className="spacer" />
                    <Button size="sm" variant="outline" onClick={chooseFiles}>
                        Add files…
                    </Button>
                    <Button
                        size="sm"
                        className="primary"
                        disabled={!folder || reading || running}
                        onClick={() => void queue.start()}
                    >
                        {running ? 'Converting…' : 'Convert'}
                    </Button>
                </div>
            )}
            {waiting.length > 0 && !running && (
                <p className="muted convert-hint">
                    Converting uses the GPU and a lot of memory: a streamed SOG of a large scene can take several
                    gigabytes and many minutes. Work files go in the folder and are removed at the end.
                </p>
            )}
            {finished && !paused && (
                <div className="convert-footer">
                    <span className="spacer" />
                    <Button size="sm" variant="outline" onClick={() => queue.clearFinished()}>
                        Convert more
                    </Button>
                </div>
            )}
        </div>
    );
};

export { ConvertScreen };
