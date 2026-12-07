import type { LogEvent } from '@playcanvas/splat-transform';

import type { StageOutcome, StageRequest } from './stages';

/** Page -> worker: run one stage. Handles and Files are structured-cloneable. */
export type StageWorkerRequest = {
    type: 'run';
    workingDir: FileSystemDirectoryHandle;
    tempDirName: string;
    stage: StageRequest;
};

/** Page -> worker: release open files before the page terminates the worker (pause, cancel). */
export type StageWorkerStop = { type: 'stop' };

/** Worker -> page. */
export type StageWorkerMessage =
    | { type: 'progress'; event: LogEvent }
    | { type: 'done'; outcome: StageOutcome & { splatTransform: string } }
    | { type: 'error'; message: string }
    | { type: 'stopped' };
