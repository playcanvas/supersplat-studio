// What Studio says: about building, files, refused edits, and errors, kept as a log the dock shows
// beside the timeline and the events. The latest unread one shows where the user looks (the status
// bar, or a banner with no project open) until it's read.

import { useCallback, useRef, useState } from 'react';

/** One thing Studio said, and when. */
type LogEntry = { id: number; at: Date; text: string; error: boolean };

// the log keeps the latest this many
const LOG_LIMIT = 500;

/**
 * The log, and what adds to it.
 *
 * @returns The entries, those unread, and `say` (a message, or null to mark everything read),
 * `fail` (an error), `read` and `clear`.
 */
const useLog = () => {
    const [entries, setEntries] = useState<LogEntry[]>([]);
    const [readTo, setReadTo] = useState(0);
    const last = useRef(0);

    const add = useCallback((text: string, error: boolean) => {
        const entry = { id: ++last.current, at: new Date(), text, error };
        setEntries((list) => [...list.slice(-(LOG_LIMIT - 1)), entry]);
    }, []);
    const read = useCallback(() => setReadTo(last.current), []);
    const say = useCallback((text: string | null) => (text === null ? read() : add(text, false)), [add, read]);
    const fail = useCallback((err: unknown) => add((err as Error).message, true), [add]);
    const clear = useCallback(() => {
        setEntries([]);
        read();
    }, [read]);

    const unread = entries.filter((entry) => entry.id > readTo);
    return { entries, unread, say, fail, read, clear };
};

export type { LogEntry };
export { useLog };
