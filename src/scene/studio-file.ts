// studio.json: everything Studio knows about a project that the experience doesn't, never published.
// - builds: how each output in build/ is made. Every record has its output's asset url in
//   build/settings.json (built or not yet), its settings, and `built`: the settings and inputs it
//   was last built from, null before its first build. An output is up to date while its settings
//   and inputs are as they were built.
// - view: how the project is shown while editing, which never affects the output.
// It points into the document by asset url, and at nodes and elements by index. In memory Studio
// holds those indices as the store's ids (StudioState), so they follow an entry when its index
// changes and come back with it on undo; written, they're indices again (StudioFile). `mapRefs` is
// the one place that lists them.

import type { IdTable } from './ops';

/** A file's size and when it last changed, which say whether it has changed since. */
type Stat = { size: number; lastModified: number };

/** What an output was last built from: its settings, and its inputs as they were then. */
type Built<Settings, Inputs> = { settings: Settings; inputs: Inputs };

/** How a source is compressed when built. */
type Compression = { format: 'sog' | 'streamed-sog' };

/** A splat built from a source file, which stays where it is: this browser keeps its handle. */
type SplatBuild = {
    id: string;
    /** The splat's asset url in build/settings.json, built or not yet. */
    url: string;
    /** The source file as last seen, which the proxy was made from, and its gaussians. */
    source: Stat & { name: string; count: number };
    /**
     * The proxy, a light stand-in the viewer shows until the splat is built: its path in the
     * project folder, and the gaussians it was made for, its share of the proxy budget then.
     */
    proxy: { path: string; target: number };
    settings: Compression;
    built: Built<Compression, Stat> | null;
};

/** How generation fills and carves the voxels, as the monorepo's job: an enclosed space, open ground, or one thing. */
type SceneType = 'indoor' | 'outdoor' | 'object';

/** How a collision is generated from the scene, its references to elements as `Ref`. */
type CollisionSettings<Ref> = {
    /** The splats it's built from. */
    splats: Ref[];
    /** A volume: only the gaussians inside it are voxelised. */
    include?: Ref;
    /** A volume: the gaussians inside it aren't. */
    exclude?: Ref;
    scene: SceneType;
    /** A walkable point, in the collision node's space, that the cluster filter, fill and carve start from. */
    seed: [number, number, number];
};

/**
 * A collision generated from the splats: its voxel asset's url in build/settings.json (a voxel
 * pair, built or not yet), how it's generated, and what it was last generated from (its inputs a
 * fingerprint of the splats and volumes as they were).
 */
type CollisionBuild<Ref> = {
    url: string;
    settings: CollisionSettings<Ref>;
    built: Built<CollisionSettings<Ref>, string> | null;
};

/** studio.json, with its references to nodes and elements as `Ref`. */
type Studio<Ref> = {
    version: 1;
    /** Names the project's source handles in this browser. */
    id: string;
    /** Gaussians the proxies have together, at most: each has a share (`proxyShares`). */
    proxyBudget: number;
    builds: {
        splats: SplatBuild[];
        /** The collision's, while it's generated (or was: switched to a file, it waits to come back). */
        collision?: CollisionBuild<Ref>;
    };
    view: {
        /** The nodes hidden in the edit view, with what's under them. */
        hidden?: Ref[];
    };
};

/** studio.json as written: references by index. */
type StudioFile = Studio<number>;

/** studio.json in memory: references by id. */
type StudioState = Studio<string>;

/** The tables a reference can point into: nodes, and the element types referred to. */
type RefTable = 'nodes' | 'splat' | 'volume';

const sameStat = (a: Stat, b: Stat) => a.size === b.size && a.lastModified === b.lastModified;

const statOf = (file: Stat): Stat => ({ size: file.size, lastModified: file.lastModified });

// JSON with each object's keys in order, so the same values compare the same however they were built
const canonical = (x: unknown) =>
    JSON.stringify(x, (_, v: unknown) =>
        v && typeof v === 'object' && !Array.isArray(v)
            ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
            : v
    );

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

/**
 * Whether an output is built from its inputs as they are now, with its settings as they are.
 *
 * @param build - The output's record.
 * @param inputs - Its inputs now.
 * @returns Whether it's up to date.
 */
const upToDate = <S, I>(build: { settings: S; built: Built<S, I> | null }, inputs: I) =>
    !!build.built && same(build.built.settings, build.settings) && same(build.built.inputs, inputs);

/** Whether a splat is built from its source as last seen, compressed as it is to be. */
const isBuilt = (record: SplatBuild) => upToDate(record, statOf(record.source));

// the least share of the proxy budget a splat has, as a part of it, so a small one keeps its gaussians
const PROXY_FLOOR = 1 / 30;

/**
 * Each splat's share of the proxy budget: its part of all the splats' gaussians, but at least a
 * thirtieth of the budget, and never more than its source has. The floors can take the total a
 * little over the budget.
 *
 * @param splats - The splats the document uses, by id, with their sources' gaussians.
 * @param budget - The proxy budget.
 * @returns Each one's share, by id.
 */
const proxyShares = (splats: readonly { id: string; source: { count: number } }[], budget: number) => {
    const total = splats.reduce((sum, r) => sum + r.source.count, 0);
    const floor = Math.round(budget * PROXY_FLOOR);
    return new Map(
        splats.map((r) => [
            r.id,
            Math.min(r.source.count, Math.max(floor, Math.round((budget * r.source.count) / total)))
        ])
    );
};

/**
 * Whether a proxy was made for a share so far from the one it has now, twice or half, that it's
 * made again. Closer than that, it stays: making one reads the whole source.
 *
 * @param record - The splat.
 * @param share - Its share now.
 * @returns Whether to make its proxy again.
 */
const proxyDrifted = (record: SplatBuild, share: number) =>
    record.proxy.target > share * 2 || record.proxy.target * 2 < share;

/** A new project's studio.json. */
const emptyStudio = (): StudioFile => ({
    version: 1,
    id: crypto.randomUUID(),
    proxyBudget: 3_000_000,
    builds: { splats: [] },
    view: {}
});

/**
 * Every reference to a node or element, mapped; those that map to nothing are dropped, and a list
 * left empty goes.
 *
 * @param studio - The studio file or state.
 * @param map - A reference's counterpart, given the table it points into.
 * @returns The same studio with every reference mapped.
 */
const mapRefs = <A, B>(studio: Studio<A>, map: (ref: A, table: RefTable) => B | undefined): Studio<B> => {
    const list = (refs: A[] | undefined, table: RefTable) => {
        const mapped = (refs ?? []).flatMap((ref) => {
            const to = map(ref, table);
            return to === undefined ? [] : [to];
        });
        return mapped.length ? mapped : undefined;
    };
    const settings = ({ splats, include, exclude, ...rest }: CollisionSettings<A>): CollisionSettings<B> => {
        const one = (ref: A | undefined) => (ref === undefined ? undefined : map(ref, 'volume'));
        const [inside, outside] = [one(include), one(exclude)];
        return {
            ...rest,
            splats: list(splats, 'splat') ?? [],
            ...(inside === undefined ? {} : { include: inside }),
            ...(outside === undefined ? {} : { exclude: outside })
        };
    };
    const { collision, ...builds } = studio.builds;
    const { hidden, ...view } = studio.view;
    const nodes = list(hidden, 'nodes');
    return {
        ...studio,
        builds: collision
            ? {
                  ...builds,
                  collision: {
                      ...collision,
                      settings: settings(collision.settings),
                      built: collision.built && { ...collision.built, settings: settings(collision.built.settings) }
                  }
              }
            : builds,
        view: nodes ? { ...view, hidden: nodes } : view
    };
};

const tableOf = (ids: IdTable, table: RefTable) => (table === 'nodes' ? ids.nodes : (ids.elements[table] ?? []));

/**
 * studio.json as read, its references as the document's ids.
 *
 * @param file - studio.json.
 * @param ids - The document's ids.
 * @returns The studio state.
 */
const stateOf = (file: StudioFile, ids: IdTable): StudioState => mapRefs(file, (i, table) => tableOf(ids, table)[i]);

/**
 * The studio state as written, its references as indices: those to entries gone are dropped, and
 * a list of nodes is in order.
 *
 * @param state - The studio state.
 * @param ids - The document's ids.
 * @returns studio.json.
 */
const fileOf = (state: StudioState, ids: IdTable): StudioFile => {
    const file = mapRefs(state, (id, table) => {
        const i = tableOf(ids, table).indexOf(id);
        return i < 0 ? undefined : i;
    });
    const { hidden } = file.view;
    return hidden ? { ...file, view: { ...file.view, hidden: [...hidden].sort((a, b) => a - b) } } : file;
};

// --- validation ---

const fail = (path: string, what: string): never => {
    throw new Error(`${path} must be ${what}`);
};

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

const object = (x: unknown, path: string) => (isObject(x) ? x : fail(path, 'an object'));

const string = (x: unknown, path: string) => (typeof x === 'string' && x ? x : fail(path, 'a string'));

const count = (x: unknown, path: string) =>
    Number.isInteger(x) && (x as number) >= 0 ? x : fail(path, 'a whole number');

const positive = (x: unknown, path: string) =>
    Number.isInteger(x) && (x as number) > 0 ? x : fail(path, 'a positive whole number');

const list = (x: unknown, path: string) => (Array.isArray(x) ? x : fail(path, 'a list'));

const stat = (x: unknown, path: string) => {
    const o = object(x, path);
    count(o.size, `${path}.size`);
    if (typeof o.lastModified !== 'number') fail(`${path}.lastModified`, 'a number');
};

const COMPRESSIONS = ['sog', 'streamed-sog'];

const compression = (x: unknown, path: string) => {
    if (!COMPRESSIONS.includes(object(x, path).format as string))
        fail(`${path}.format`, `one of ${COMPRESSIONS.join(', ')}`);
};

const SCENE_TYPES = ['indoor', 'outdoor', 'object'];

const collisionSettings = (x: unknown, path: string) => {
    const o = object(x, path);
    list(o.splats, `${path}.splats`).forEach((n, i) => count(n, `${path}.splats[${i}]`));
    if (o.include !== undefined) count(o.include, `${path}.include`);
    if (o.exclude !== undefined) count(o.exclude, `${path}.exclude`);
    if (!SCENE_TYPES.includes(o.scene as string)) fail(`${path}.scene`, `one of ${SCENE_TYPES.join(', ')}`);
    const seed = list(o.seed, `${path}.seed`);
    if (seed.length !== 3 || seed.some((v) => typeof v !== 'number')) fail(`${path}.seed`, 'three numbers');
};

const collisionBuild = (x: unknown, path: string) => {
    const o = object(x, path);
    string(o.url, `${path}.url`);
    collisionSettings(o.settings, `${path}.settings`);
    if (o.built !== null) {
        const built = object(o.built, `${path}.built`);
        collisionSettings(built.settings, `${path}.built.settings`);
        string(built.inputs, `${path}.built.inputs`);
    }
};

const splatBuild = (x: unknown, path: string) => {
    const o = object(x, path);
    string(o.id, `${path}.id`);
    string(o.url, `${path}.url`);
    stat(o.source, `${path}.source`);
    string((o.source as Record<string, unknown>).name, `${path}.source.name`);
    count((o.source as Record<string, unknown>).count, `${path}.source.count`);
    const proxy = object(o.proxy, `${path}.proxy`);
    string(proxy.path, `${path}.proxy.path`);
    positive(proxy.target, `${path}.proxy.target`);
    compression(o.settings, `${path}.settings`);
    if (o.built !== null) {
        const built = object(o.built, `${path}.built`);
        compression(built.settings, `${path}.built.settings`);
        stat(built.inputs, `${path}.built.inputs`);
    }
};

/**
 * Checks studio.json as read.
 *
 * @param json - The parsed file.
 * @returns It, typed.
 */
const validateStudio = (json: unknown): StudioFile => {
    const o = object(json, 'studio.json');
    if (o.version !== 1) fail('studio.json version', '1');
    string(o.id, 'studio.json id');
    positive(o.proxyBudget, 'studio.json proxyBudget');
    const builds = object(o.builds, 'studio.json builds');
    list(builds.splats, 'studio.json builds.splats').forEach((b, i) =>
        splatBuild(b, `studio.json builds.splats[${i}]`)
    );
    if (builds.collision !== undefined) collisionBuild(builds.collision, 'studio.json builds.collision');
    const view = object(o.view, 'studio.json view');
    if (view.hidden !== undefined)
        list(view.hidden, 'studio.json view.hidden').forEach((n, i) => count(n, `studio.json view.hidden[${i}]`));
    return json as StudioFile;
};

export type {
    Built,
    CollisionBuild,
    CollisionSettings,
    Compression,
    SceneType,
    SplatBuild,
    Stat,
    Studio,
    StudioFile,
    StudioState
};
export { emptyStudio, fileOf, isBuilt, proxyDrifted, proxyShares, sameStat, stateOf, statOf, upToDate, validateStudio };
