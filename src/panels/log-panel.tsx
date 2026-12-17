import { useEffect, useRef } from 'react';

import type { LogEntry } from '../app/use-log';
import { Button } from '../ui-kit';

type LogPanelProps = {
    entries: LogEntry[];
    onClear: () => void;
};

const time = (at: Date) => at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * What Studio has said, oldest first, in the dock beside the timeline and the events: what it built,
 * what it refused and why, and errors, marked.
 */
const LogPanel = ({ entries, onClear }: LogPanelProps) => {
    const list = useRef<HTMLOListElement>(null);
    // the latest in view as they come
    useEffect(() => {
        list.current?.scrollTo({ top: list.current.scrollHeight });
    }, [entries.length]);
    return (
        <div className="log-panel">
            {entries.length ? (
                <ol ref={list} className="log-list">
                    {entries.map((entry) => (
                        <li key={entry.id} className={entry.error ? 'log-entry error' : 'log-entry'}>
                            <span className="log-time">{time(entry.at)}</span>
                            <span>{entry.text}</span>
                        </li>
                    ))}
                </ol>
            ) : (
                <p className="log-empty">
                    Nothing yet. What Studio builds, what it can’t do and why, and errors, are listed here.
                </p>
            )}
            {entries.length > 0 && (
                <div className="log-foot">
                    <Button small onClick={onClear}>
                        Clear
                    </Button>
                </div>
            )}
        </div>
    );
};

export { LogPanel };
