// A proxy of a gaussian splat PLY: a subset of its gaussians, small enough to view at once, made
// fast enough to make on dropping the file. Each gaussian is kept with a probability by how much
// of the picture it covers (its opacity times its area), so large and opaque ones always stay
// and the many small ones are thinned; a kept one grows to cover for those dropped around it.
// Two passes over the file, streamed: the first (over a sample of it, for a large file) finds
// the rate giving the target count, the second keeps gaussians at it. Only position, colour
// (without view-dependent bands), opacity, scale and rotation are kept.
// No DOM: it runs in a worker, or in Node for measuring.

/** Reads `length` bytes of the file from `offset`. */
type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

type ProxyOptions = {
    /** Gaussians wanted in the proxy. */
    target: number;
    /** How much a kept gaussian grows to cover for dropped ones: 0 none, 1 their whole area. */
    compensate?: number;
    /** How to score a gaussian: by opacity times area, or all alike (a uniform subset). */
    score?: 'area' | 'uniform';
    /** Bytes of the file the first pass reads at most, spread through it. */
    sampleBytes?: number;
    onProgress?: (done: number) => void;
};

type ProxyResult = {
    ply: Uint8Array;
    count: number;
    sourceCount: number;
};

const FIELDS = [
    'x',
    'y',
    'z',
    'f_dc_0',
    'f_dc_1',
    'f_dc_2',
    'opacity',
    'scale_0',
    'scale_1',
    'scale_2',
    'rot_0',
    'rot_1',
    'rot_2',
    'rot_3'
];
const [OPACITY, S0, S1, S2] = [6, 7, 8, 9];

type Layout = { count: number; dataOffset: number; stride: number; offsets: number[] };

const parseHeader = async (read: ReadAt, size: number): Promise<Layout> => {
    const head = await read(0, Math.min(size, 64 * 1024));
    const text = new TextDecoder('latin1').decode(head);
    const end = text.indexOf('end_header\n');
    if (!text.startsWith('ply\n') || end < 0) throw new Error('Not a PLY file');
    const lines = text.slice(0, end).split('\n');
    if (!lines.some((l) => l.startsWith('format binary_little_endian')))
        throw new Error('Only binary little-endian PLY is supported');
    let count = -1;
    let stride = 0;
    let inVertex = false;
    const at = new Map<string, number>();
    for (const line of lines) {
        const [kind, a, b] = line.trim().split(/\s+/);
        if (kind === 'element') {
            if (inVertex) break;
            if (a !== 'vertex') throw new Error('The vertex element must come first');
            inVertex = true;
            count = Number(b);
        } else if (kind === 'property' && inVertex) {
            if (a === 'list') throw new Error('List properties are not supported');
            if (a !== 'float' && a !== 'float32')
                throw new Error(`Property ${b} is ${a}: only float properties are supported`);
            at.set(b, stride);
            stride += 4;
        }
    }
    const offsets = FIELDS.map((f) => {
        const o = at.get(f);
        if (o === undefined) throw new Error(`The PLY has no ${f}`);
        return o / 4;
    });
    return { count, dataOffset: end + 'end_header\n'.length, stride, offsets };
};

// a gaussian's score, as a log: its opacity times the area of its two largest axes
const logScore = (row: Float32Array, base: number, o: number[]) => {
    const op = row[base + o[OPACITY]];
    const logOpacity = op > 20 ? 0 : -Math.log1p(Math.exp(-op));
    const a = row[base + o[S0]];
    const b = row[base + o[S1]];
    const c = row[base + o[S2]];
    const smallest = Math.min(a, b, c);
    return logOpacity + a + b + c - smallest;
};

// a uniform value in [0, 1) from a gaussian's index, the same on both passes and every run
const hash01 = (i: number) => {
    let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
};

const BIN_MIN = -64;
const BIN_MAX = 32;
const BINS_PER_UNIT = 32;
const BINS = (BIN_MAX - BIN_MIN) * BINS_PER_UNIT;

/**
 * The scale c making the expected count of sum(min(1, c * score)) the target, from a histogram
 * of log scores (counts and score sums per bin), as a log.
 */
const solveLogRate = (counts: Float64Array, sums: Float64Array, target: number) => {
    // at bin k's low edge t: those above all kept, those below kept with probability score / t
    let above = 0;
    let below = 0;
    for (let k = 0; k < BINS; k++) above += counts[k];
    let last = Infinity;
    for (let k = 0; k < BINS; k++) {
        const logEdge = BIN_MIN + k / BINS_PER_UNIT;
        const expected = above + below / Math.exp(logEdge);
        if (expected <= target) {
            // between this edge and the one before, where the expected count crosses the target
            const t = k === 0 ? 0 : (last - target) / (last - expected);
            return -(logEdge - (1 - t) / BINS_PER_UNIT);
        }
        last = expected;
        above -= counts[k];
        below += sums[k];
    }
    // even the largest gaussians alone are more than the target: keep those
    return -BIN_MAX;
};

const CHUNK_BYTES = 32 * 1024 * 1024;
const SAMPLE_BYTES = 1024 * 1024;

/**
 * Makes a proxy of a gaussian splat PLY.
 *
 * @param read - Reads bytes of the file.
 * @param size - The file's size in bytes.
 * @param options - The target count and how to choose.
 * @returns The proxy as a PLY, with its count and the source's.
 */
const makeProxy = async (read: ReadAt, size: number, options: ProxyOptions): Promise<ProxyResult> => {
    const { target, compensate = 1, score = 'area', sampleBytes = 1024 * 1024 * 1024, onProgress } = options;
    const { count, dataOffset, stride, offsets } = await parseHeader(read, size);
    if (dataOffset + count * stride > size) throw new Error('The PLY is shorter than its header says');
    const floatsPerRow = stride / 4;
    const rowsPerChunk = Math.max(1, Math.floor(CHUNK_BYTES / stride));
    const chunks = Math.ceil(count / rowsPerChunk);
    type Block = { first: number; rows: number };
    const readChunk = async ({ first, rows }: Block) => {
        const bytes = await read(dataOffset + first * stride, rows * stride);
        const aligned = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
        return { first, rows, data: new Float32Array(aligned.buffer, aligned.byteOffset, rows * floatsPerRow) };
    };
    // the chunks in order, each read while the one before it is worked on
    const eachChunk = async (list: Block[], work: (c: Awaited<ReturnType<typeof readChunk>>) => void) => {
        let next = list.length ? readChunk(list[0]) : null;
        for (let i = 0; i < list.length; i++) {
            const current = await next!;
            next = i + 1 < list.length ? readChunk(list[i + 1]) : null;
            work(current);
        }
    };

    const all = Array.from({ length: chunks }, (_, k) => ({
        first: k * rowsPerChunk,
        rows: Math.min(rowsPerChunk, count - k * rowsPerChunk)
    }));
    // the first pass reads the whole file, or for a large one small blocks spread evenly through it
    // (many, as a file's gaussians are often in spatial order, so a few large blocks are a few places)
    const rowsPerSample = Math.max(1, Math.floor(SAMPLE_BYTES / stride));
    const samples = Math.floor(sampleBytes / (rowsPerSample * stride));
    const sampled =
        count * stride <= sampleBytes || samples * rowsPerSample >= count
            ? all
            : Array.from({ length: samples }, (_, k) => ({
                  first: Math.floor((k * (count - rowsPerSample)) / (samples - 1)),
                  rows: rowsPerSample
              }));
    // progress: the first pass's chunks, then the second's
    const work = sampled.length + chunks;
    let done = 0;

    // --- the first pass: the rate giving the target ---
    let logRate = 0;
    if (score === 'uniform' || count <= target) {
        logRate = count <= target ? Infinity : Math.log(target / count);
    } else {
        const counts = new Float64Array(BINS);
        const sums = new Float64Array(BINS);
        let seen = 0;
        await eachChunk(sampled, ({ rows, data }) => {
            for (let r = 0; r < rows; r++) {
                const s = logScore(data, r * floatsPerRow, offsets);
                if (!Number.isFinite(s)) continue;
                const k = Math.min(BINS - 1, Math.max(0, Math.floor((s - BIN_MIN) * BINS_PER_UNIT)));
                counts[k]++;
                sums[k] += Math.exp(s);
            }
            seen += rows;
            onProgress?.(++done / work);
        });
        // scaled to the whole file
        const scale = count / seen;
        for (let k = 0; k < BINS; k++) {
            counts[k] *= scale;
            sums[k] *= scale;
        }
        logRate = solveLogRate(counts, sums, target);
    }
    done = sampled.length;

    // --- the second pass: keep each gaussian with its probability ---
    let out = new Float32Array(Math.ceil(Math.min(count, target * 1.1 + 1024)) * FIELDS.length);
    let kept = 0;
    const grow = compensate / 2;
    await eachChunk(all, ({ first, rows, data }) => {
        for (let r = 0; r < rows; r++) {
            const base = r * floatsPerRow;
            const logP = score === 'uniform' ? logRate : Math.min(0, logRate + logScore(data, base, offsets));
            if (!(logP >= 0) && !(hash01(first + r) < Math.exp(logP))) continue;
            if (kept * FIELDS.length >= out.length) {
                const bigger = new Float32Array(out.length * 2);
                bigger.set(out);
                out = bigger;
            }
            const o = kept * FIELDS.length;
            for (let f = 0; f < FIELDS.length; f++) out[o + f] = data[base + offsets[f]];
            if (logP < 0 && grow > 0) {
                // the area of 1/p of it: each axis by (1/p)^(compensate/2)
                const d = -logP * grow;
                out[o + S0] += d;
                out[o + S1] += d;
                out[o + S2] += d;
            }
            kept++;
        }
        onProgress?.(++done / work);
    });

    const header = `ply\nformat binary_little_endian 1.0\ncomment proxy of ${count} gaussians\nelement vertex ${kept}\n${FIELDS.map((f) => `property float ${f}`).join('\n')}\nend_header\n`;
    const head = new TextEncoder().encode(header);
    const ply = new Uint8Array(head.length + kept * FIELDS.length * 4);
    ply.set(head);
    ply.set(new Uint8Array(out.buffer, 0, kept * FIELDS.length * 4), head.length);
    return { ply, count: kept, sourceCount: count };
};

export type { ProxyOptions, ProxyResult, ReadAt };
export { makeProxy, parseHeader };
