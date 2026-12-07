/**
 * View model for the streamed-SOG page: the four steps, the LOD ladder, the
 * active stage's sub-steps, overall progress and time left, plus the up-front
 * estimates shown before a job starts. Pure: built from the job record, the
 * input's header count, and the live stage's log events.
 */

import type { LogEvent } from '@playcanvas/splat-transform';

import { levelCounts, lodLevelCount, plannedStages, stageKey, tempDirName } from './plan';
import type { Job, Stage } from './plan';

// Seconds per million gaussians, measured in the 2026-10-07 spike (M4 Max).
// Only the ratios matter for progress; the ETA is recalibrated from the
// stages that actually finish.
const PREPARE_S_PER_M = 0.8;
const DECIMATE_S_PER_M = 4.7;
const WRITE_S_PER_M = 2.5;

// Memory and disk estimates from the same spike: 107 B per source gaussian
// at peak in Chrome, ~25 B of output per source gaussian at SH0.
const PEAK_BYTES_PER_GAUSSIAN = 110;
const BASE_MEMORY_BYTES = 1.5e9;

export const DECIMATE_SUB_STEPS = ['Read positions', 'Partition', 'Plan merges', 'Merge and write'] as const;
const DECIMATE_SUB_STEP_WEIGHTS = [1, 2, 85, 12];

// ---- live stage progress (reduced from splat-transform log events) ----------

export type StageProgress = {
    /** Index into the stage's sub-steps (decimate: DECIMATE_SUB_STEPS; prepare: 0 sort, 1 write; write: 0 index, 1 encode). */
    subStep: number;
    /** Progress within the sub-step, when a bar or a numbered scope reports it. */
    fraction: number | null;
    /** Encode stage: units written so far, of `units`. */
    unit?: number;
    units?: number;
};

export const initialStageProgress = (): StageProgress => ({ subStep: 0, fraction: null });

const isUnitScope = (name: string) => /^\d+_\d+$/.test(name) || name === 'env';

/** Fold one splat-transform log event into the live progress of `stage`. */
export const applyLogEvent = (stage: Stage, progress: StageProgress, event: LogEvent): StageProgress => {
    if (event.kind !== 'barStart' && event.kind !== 'barTick' && event.kind !== 'scopeStart') {
        return progress;
    }
    const name = event.name;
    const ratio =
        event.kind === 'barTick' && event.total > 0
            ? event.current / event.total
            : event.kind === 'barStart'
              ? 0
              : null;

    if (stage.kind === 'decimate') {
        const subStep =
            name === 'reading positions'
                ? 0
                : name === 'Partitioning'
                  ? 1
                  : name === 'planning local merges' ||
                      name === 'computing merge priorities' ||
                      name.startsWith('Selecting merges')
                    ? 2
                    : name === 'merging' || name === 'Writing'
                      ? 3
                      : null;
        if (subStep === null || subStep < progress.subStep) {
            return progress;
        }
        return { subStep, fraction: event.kind === 'scopeStart' ? null : ratio };
    }

    if (stage.kind === 'prepare') {
        return name === 'Writing' ? { subStep: 1, fraction: ratio } : progress;
    }

    // write stage: spatial index ('chunking' bar), then one numbered scope per unit
    if (name === 'chunking') {
        return { subStep: 0, fraction: ratio };
    }
    if (event.kind === 'scopeStart' && isUnitScope(name) && event.total) {
        const unit = (event.index ?? 1) - 1;
        return { subStep: 1, fraction: unit / event.total, unit, units: event.total };
    }
    return progress;
};

/** 0..1 progress through a stage. */
export const stageFraction = (stage: Stage, progress: StageProgress): number => {
    const within = progress.fraction ?? 0;
    if (stage.kind === 'decimate') {
        const total = DECIMATE_SUB_STEP_WEIGHTS.reduce((a, b) => a + b, 0);
        const before = DECIMATE_SUB_STEP_WEIGHTS.slice(0, progress.subStep).reduce((a, b) => a + b, 0);
        return (before + DECIMATE_SUB_STEP_WEIGHTS[progress.subStep] * within) / total;
    }
    if (stage.kind === 'prepare') {
        // filtering + Morton ordering reports no bar; writing is ~3/4 of the stage
        return progress.subStep === 0 ? 0 : 0.25 + 0.75 * within;
    }
    return progress.subStep === 0 ? 0.35 * within : 0.35 + 0.65 * within;
};

// ---- the run screen ---------------------------------------------------------

export type ItemStatus = 'done' | 'active' | 'pending' | 'restarts';

export type LevelView = { level: number; count: number; status: ItemStatus; fraction?: number };

export type StepView = {
    id: 'prepare' | 'levels' | 'write' | 'cleanup';
    title: string;
    detail: string;
    status: ItemStatus;
    durationMs?: number;
    /** 0..1 progress through the step, for steps with their own bar (the write step while it runs). */
    fraction?: number;
};

export type RunView = {
    steps: StepView[];
    levels: LevelView[];
    /** The active decimation's sub-steps, or null when no decimation is running. */
    subSteps: { label: string; status: 'done' | 'active' | 'pending'; fraction?: number }[] | null;
    /** 0..1 */
    fraction: number;
    /** Estimated time left, or null until there is enough to go on. */
    etaMs: number | null;
    /** The running (or restarting) stage in words, or null when none. */
    activeStage: StageWords | null;
};

export type StageWords = {
    /** "LOD 3", "Preparing the source", "Writing the streamed SOG" */
    name: string;
    /** "while LOD 3 was being built" */
    during: string;
};

/** A stage described for the pause, interrupted and failed messages. */
export const describeStage = (stage: Stage): StageWords => {
    switch (stage.kind) {
        case 'prepare':
            return { name: 'Preparing the source', during: 'while the source was being prepared' };
        case 'decimate':
            return { name: `LOD ${stage.level}`, during: `while LOD ${stage.level} was being built` };
        case 'write':
            return { name: 'Writing the streamed SOG', during: 'while the streamed SOG was being written' };
    }
};

export type RunInput = {
    job: Job;
    /** Gaussian count from the input header (before filtering), for planning before prepare finishes. */
    estimatedCount: number;
    /** The stage running now, or the one that will restart (paused / interrupted). */
    active: { stage: Stage; progress: StageProgress; elapsedMs: number } | null;
    /** false when paused or interrupted: the active stage shows as restarting. */
    running: boolean;
};

const stageWeight = (stage: Stage, counts: number[]): number => {
    const total = counts.reduce((a, b) => a + b, 0);
    switch (stage.kind) {
        case 'prepare':
            return PREPARE_S_PER_M * counts[0];
        case 'decimate':
            return DECIMATE_S_PER_M * counts[stage.level - 1];
        case 'write':
            return WRITE_S_PER_M * total;
    }
};

/** Gaussians per level, finished levels exact and the rest projected by halving. */
export const projectedLevelCounts = (job: Job, estimatedCount: number): number[] => {
    const known = levelCounts(job);
    const lod0 = known[0] ?? estimatedCount;
    const counts = [lod0];
    for (let level = 1; level <= lodLevelCount(lod0); level++) {
        counts.push(known[level] ?? Math.round(counts[level - 1] / 2));
    }
    return counts;
};

export const formatCount = (n: number): string =>
    n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : `${n}`;

export const formatBytes = (bytes: number): string =>
    bytes >= 1e9
        ? `${(bytes / 1e9).toFixed(1)} GB`
        : bytes >= 1e6
          ? `${Math.round(bytes / 1e6)} MB`
          : `${Math.round(bytes / 1e3)} KB`;

export const formatDuration = (ms: number): string => {
    const s = Math.round(ms / 1000);
    if (s < 60) {
        return `${s}s`;
    }
    if (s < 3600) {
        return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
    }
    return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
};

export const buildRunView = ({ job, estimatedCount, active, running }: RunInput): RunView => {
    const counts = projectedLevelCounts(job, estimatedCount);
    const stages = plannedStages(job, estimatedCount);
    const levelCount = counts.length - 1;
    const activeKey = active ? stageKey(active.stage) : null;
    const activeFraction = active && running ? stageFraction(active.stage, active.progress) : 0;
    const statusOf = (stage: Stage): ItemStatus =>
        job.finished[stageKey(stage)]
            ? 'done'
            : stageKey(stage) === activeKey
              ? running
                  ? 'active'
                  : 'restarts'
              : 'pending';

    // overall progress, and an ETA calibrated by the finished stages' measured times
    let total = 0;
    let completed = 0;
    let measuredMs = 0;
    let predictedForMeasured = 0;
    for (const stage of stages) {
        const weight = stageWeight(stage, counts);
        total += weight;
        const finished = job.finished[stageKey(stage)];
        if (finished) {
            completed += weight;
            measuredMs += finished.durationMs;
            predictedForMeasured += weight;
        } else if (stageKey(stage) === activeKey) {
            completed += weight * activeFraction;
        }
    }
    const fraction = total > 0 ? completed / total : 0;
    let etaMs: number | null = null;
    if (predictedForMeasured > 0) {
        etaMs = ((total - completed) * measuredMs) / predictedForMeasured;
    } else if (active && running && activeFraction > 0.05) {
        // no finished stage yet: extrapolate from the active one
        const weight = stageWeight(active.stage, counts);
        etaMs = (active.elapsedMs / (weight * activeFraction)) * (total - completed);
    }

    const levels: LevelView[] = counts.map((count, level) => {
        const stage: Stage = level === 0 ? { kind: 'prepare' } : { kind: 'decimate', level };
        const status = statusOf(stage);
        return status === 'active' ? { level, count, status, fraction: activeFraction } : { level, count, status };
    });

    const decimating = active?.stage.kind === 'decimate' ? active : null;
    const decimatingLevel = active?.stage.kind === 'decimate' ? active.stage.level : 0;
    const subSteps =
        decimating && running
            ? DECIMATE_SUB_STEPS.map((label, i) => {
                  const sub = decimating.progress.subStep;
                  if (i < sub) {
                      return { label, status: 'done' as const };
                  }
                  if (i > sub) {
                      return { label, status: 'pending' as const };
                  }
                  return decimating.progress.fraction === null
                      ? { label, status: 'active' as const }
                      : { label, status: 'active' as const, fraction: decimating.progress.fraction };
              })
            : null;

    // the four steps
    const prepared = job.finished.prepare;
    const decimations = stages.filter((s) => s.kind === 'decimate');
    const levelsDone = decimations.filter((s) => job.finished[stageKey(s)]).length;
    const levelsStatus: ItemStatus =
        levelsDone === decimations.length && prepared
            ? 'done'
            : decimating
              ? running
                  ? 'active'
                  : 'restarts'
              : 'pending';
    const written = job.finished.write;
    const removed = prepared?.count !== undefined ? estimatedCount - prepared.count : null;

    const steps: StepView[] = [
        {
            id: 'prepare',
            title: 'Prepare source',
            status: statusOf({ kind: 'prepare' }),
            detail: prepared
                ? removed && removed > 0
                    ? `Removed ${formatCount(removed)} invalid or transparent splats, sorted spatially`
                    : 'Sorted spatially'
                : 'Remove invalid splats and sort spatially',
            durationMs: prepared?.durationMs
        },
        {
            id: 'levels',
            title: 'Build detail levels',
            status: levelsStatus,
            detail:
                levelCount === 0
                    ? 'Under 1M gaussians: no extra levels needed'
                    : levelsStatus === 'done'
                      ? `${levelCount} levels built`
                      : decimating
                        ? running
                            ? `LOD ${decimatingLevel} of ${levelCount} · ${DECIMATE_SUB_STEPS[decimating.progress.subStep].toLowerCase()}`
                            : `${levelsDone} of ${levelCount} levels built · LOD ${decimatingLevel} restarts when you resume`
                        : `${levelsDone} of ${levelCount} levels built`,
            // finished levels' time so far; the page adds the running level's elapsed time
            durationMs:
                levelsDone > 0
                    ? decimations.reduce((sum, s) => sum + (job.finished[stageKey(s)]?.durationMs ?? 0), 0)
                    : undefined
        },
        {
            id: 'write',
            title: 'Write streamed SOG',
            status: statusOf({ kind: 'write' }),
            detail: written
                ? `${counts.length} levels · ${formatBytes(written.bytes)}`
                : active?.stage.kind === 'write' && running
                  ? active.progress.subStep === 0
                      ? 'Building spatial index'
                      : `Encoding chunks · ${(active.progress.unit ?? 0) + 1} of ${active.progress.units ?? '?'}`
                  : active?.stage.kind === 'write'
                    ? 'Restarts when you resume'
                    : `${counts.length} levels`,
            durationMs: written?.durationMs,
            fraction: active?.stage.kind === 'write' && running ? activeFraction : undefined
        },
        {
            id: 'cleanup',
            title: 'Clean up',
            // once written, cleanup is what runs (or what Resume finishes)
            status: written ? (running ? 'active' : 'restarts') : 'pending',
            detail: job.keepWorkFiles ? `Keep the work files in ${tempDirName(job.name)}` : 'Remove the work files'
        }
    ];

    return {
        steps,
        levels,
        subSteps,
        fraction,
        etaMs,
        activeStage: active ? describeStage(active.stage) : null
    };
};

// ---- the setup screen -------------------------------------------------------

export type JobEstimate = {
    /** Levels in the output, LOD 0 included. */
    levels: number;
    /** Free disk the working folder needs (work files plus output). */
    diskBytes: number;
    /** Peak memory across the browser's processes. */
    memoryBytes: number;
    /** Approximate output size. */
    outputBytes: number;
    /** Memory or speed caveat for this input format, if any. */
    warning: string | null;
};

const shCoefficientsPerChannel = (bands: number) => (bands + 1) ** 2 - 1;

export const estimateJob = ({
    format,
    count,
    shBands
}: {
    format: string;
    count: number;
    shBands: number;
}): JobEstimate => {
    // lod0.ply stores 14 floats plus the SH rest coefficients per gaussian, and
    // the halving levels add up to about the same again
    const plyBytes = count * (14 + 3 * shCoefficientsPerChannel(shBands)) * 4;
    const outputBytes = count * (shBands > 0 ? 30 : 25);
    const warning =
        format === 'ksplat'
            ? 'KSPLAT files are decoded whole, so preparing them needs about as much memory as the scene as a PLY.'
            : format === 'spz'
              ? 'SPZ files are decompressed into memory while they are prepared, which needs extra memory.'
              : format === 'lod' || format === 'lcc' || format === 'lcc2'
                ? 'This format already has detail levels; they are rebuilt from the finest one. Reading it is slower than a PLY.'
                : null;
    return {
        levels: lodLevelCount(count) + 1,
        diskBytes: (2 * plyBytes + outputBytes) * 1.1,
        memoryBytes: count * PEAK_BYTES_PER_GAUSSIAN + BASE_MEMORY_BYTES,
        outputBytes,
        warning
    };
};
