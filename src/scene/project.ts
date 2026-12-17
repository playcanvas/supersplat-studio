// A Studio project: a folder holding
// - studio.json: what Studio knows that the experience doesn't (studio-file.ts),
// - proxies/: a light stand-in for each source, which the viewer shows until the splat is built,
// - build/: settings.json and the compressed splats, the experience as it is published.
// Sources stay where they are: this browser keeps their handles, and studio.json what they were.

import { defaultSettings, importSettings, validateSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, GsplatFormat, SceneBounds } from '@playcanvas/supersplat-viewer/settings';

import { listFiles, readText, serveFolder, writeText } from './folder';
import { recall, remember } from './recent';
import { emptyStudio, isBuilt, validateStudio } from './studio-file';
import type { Compression, SplatBuild, Studio, StudioFile } from './studio-file';

const STUDIO = 'studio.json';
/** The folder in a project that the experience is built to. */
const BUILD = 'build';
const PROXIES = 'proxies';

/**
 * Where an open project's files are: its folder, and the build folder, which holds settings.json
 * and is the document's base, served to the viewer at `base`.
 */
type ProjectSource = {
    name: string;
    root: FileSystemDirectoryHandle;
    handle: FileSystemDirectoryHandle;
    base: string;
};

/** An open project: its v3 document and studio.json, and where its files are. */
type OpenScene = {
    source: ProjectSource;
    document: ExperienceSettingsV3;
    studio: StudioFile;
    /** Not yet written: a new experience. */
    unsaved?: boolean;
    /** build/settings.json as it was when opened, or null when it had none (a new experience). */
    original?: string | null;
    /** The files Studio has put in the build folder since the project opened. */
    created?: string[];
    /**
     * An imported v1 or v2 scene, migrated again once the splat has loaded, with its bounds and
     * an animated sequence's length: the document as viewer 1.44.0 showed it. Nothing is written
     * until then.
     */
    migrate?: (loaded: { bounds: SceneBounds; gsafDuration?: number }) => ExperienceSettingsV3;
};

const STREAMED_ABOVE = 1_000_000;

/** Whether a folder holds a Studio project. */
const isProject = async (folder: FileSystemDirectoryHandle) => (await listFiles(folder)).includes(STUDIO);

// studio.json, which Studio writes only valid; anything else is refused
const readStudio = async (root: FileSystemDirectoryHandle) => {
    const where = `${root.name}/${STUDIO}`;
    let json: unknown;
    try {
        json = JSON.parse(await readText(root, STUDIO));
    } catch (err) {
        throw new Error(`${where} isn't JSON: ${(err as Error).message}`);
    }
    try {
        return validateStudio(json);
    } catch (err) {
        throw new Error(`${where} isn't valid: ${(err as Error).message}`);
    }
};

const writeStudio = (root: FileSystemDirectoryHandle, studio: StudioFile) =>
    writeText(root, STUDIO, `${JSON.stringify(studio, null, 4)}\n`);

// a project's folder served, with the document's base its build folder
const serveProject = async (root: FileSystemDirectoryHandle) => {
    const base = await serveFolder(root, STUDIO);
    const build = await root.getDirectoryHandle(BUILD, { create: true });
    return { build, base: new URL(`${BUILD}/`, base).href };
};

// the viewer's defaults, with no nodes, cameras or splats
const emptyDocument = () => {
    const document = importSettings({ ...defaultSettings(), cameras: [] });
    document.nodes = [];
    return document;
};

/**
 * Starts a project in a folder: studio.json, and an empty experience to be written to build/.
 *
 * @param root - The folder, opened for writing, with no project or experience in it.
 * @returns The scene, unsaved, with its project.
 */
const createProject = async (root: FileSystemDirectoryHandle): Promise<OpenScene> => {
    if (await isProject(root)) throw new Error(`${root.name} already holds a project: open it instead`);
    const studio = emptyStudio();
    await writeStudio(root, studio);
    const { build, base } = await serveProject(root);
    return {
        source: { name: root.name, handle: build, root, base },
        document: emptyDocument(),
        unsaved: true,
        original: null,
        created: [],
        studio
    };
};

// build/settings.json, which Studio writes only once it's valid v3; anything else is refused
const parseDocument = (root: FileSystemDirectoryHandle, text: string) => {
    const where = `${root.name}/${BUILD}/settings.json`;
    let json: unknown;
    try {
        json = JSON.parse(text);
    } catch (err) {
        throw new Error(`${where} isn't JSON: ${(err as Error).message}`);
    }
    if ((json as { version?: unknown } | null)?.version !== 3) throw new Error(`${where} isn't v3 settings`);
    try {
        validateSettings(json, { strict: true });
    } catch (err) {
        throw new Error(`${where} isn't valid: ${(err as Error).message}`);
    }
    return json as ExperienceSettingsV3;
};

/**
 * Opens a project.
 *
 * @param root - The project folder.
 * @returns The scene, with its project.
 */
const openProject = async (root: FileSystemDirectoryHandle): Promise<OpenScene> => {
    if (!(await isProject(root))) {
        throw new Error(`${root.name} isn't a Studio project (it has no studio.json): start one with New`);
    }
    const studio = await readStudio(root);
    const { build, base } = await serveProject(root);
    const source = { name: root.name, handle: build, root, base };
    if (!(await listFiles(build)).includes('settings.json')) {
        return { source, document: emptyDocument(), studio, unsaved: true, original: null, created: [] };
    }
    const text = await readText(build, 'settings.json');
    return { source, document: parseDocument(root, text), studio, original: text, created: [] };
};

// A generated collision as the viewer shows it: left out until it's first built, as its file isn't
// there, then its url versioned by what it was built from, so the viewer loads it again when it's
// generated again
const withGenerated = (doc: ExperienceSettingsV3, studio: Pick<Studio<unknown>, 'builds'>) => {
    const record = studio.builds.collision;
    const collision = doc.elements?.collision?.[0];
    const url = collision && 'voxel' in collision ? doc.assets.voxel?.[collision.voxel]?.url : undefined;
    if (!record || url !== record.url) return doc;
    if (!record.built) {
        const { collision: _, ...elements } = doc.elements!;
        return { ...doc, elements };
    }
    const voxel = doc.assets.voxel!.map((a) => (a.url === url ? { ...a, url: `${url}?v=${record.built!.inputs}` } : a));
    return { ...doc, assets: { ...doc.assets, voxel } };
};

/**
 * The document as the viewer shows it: each splat not built from its source as it is shows its
 * proxy, and a generated collision shows once it's built. The same document when that changes
 * nothing.
 *
 * @param doc - The document.
 * @param studio - Its project.
 * @returns The document to show.
 */
const withProxies = (shownDoc: ExperienceSettingsV3, studio: Pick<Studio<unknown>, 'builds'>): ExperienceSettingsV3 => {
    const doc = withGenerated(shownDoc, studio);
    const gsplat = doc.assets.gsplat;
    if (!gsplat?.length) return doc;
    let changed = false;
    const shown = gsplat.map((asset) => {
        const record = studio.builds.splats.find((r) => r.url === asset.url);
        if (!record || isBuilt(record)) return asset;
        changed = true;
        // the time the source last changed, and the proxy's share, tell the viewer to load a proxy made again
        const version = `${record.source.lastModified}-${record.proxy.target}`;
        return { ...asset, url: `../${record.proxy.path}?v=${version}`, format: 'ply' as GsplatFormat };
    });
    return changed ? { ...doc, assets: { ...doc.assets, gsplat: shown } } : doc;
};

const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');

/**
 * How a source is compressed unless the user says: above a million gaussians to a streamed SOG,
 * which loads progressively, else to a SOG.
 *
 * @param count - The source's gaussians.
 * @returns The compression.
 */
const defaultCompression = (count: number): Compression => ({
    format: count > STREAMED_ABOVE ? 'streamed-sog' : 'sog'
});

/**
 * Where a source's splat is built to, in build/, under a name nothing else has.
 *
 * @param build - The build folder.
 * @param studio - The project.
 * @param name - The source's file name.
 * @param compression - How it is compressed.
 * @returns The splat's asset.
 */
const plannedAsset = async (
    build: FileSystemDirectoryHandle,
    studio: Pick<Studio<unknown>, 'builds'>,
    name: string,
    compression: Compression
) => {
    const streamed = compression.format === 'streamed-sog';
    const taken = new Set([...studio.builds.splats.map((r) => r.url.split('/')[0]), ...(await entryNames(build))]);
    const stem = stemOf(name);
    for (let n = 1; ; n++) {
        const base = n === 1 ? stem : `${stem}-${n}`;
        const top = streamed ? base : `${base}.sog`;
        if (taken.has(top)) continue;
        return {
            name: stem,
            url: streamed ? `${base}/lod-meta.json` : top,
            format: (streamed ? 'streamed-sog' : 'sog') as GsplatFormat
        };
    }
};

const entryNames = async (folder: FileSystemDirectoryHandle) => {
    const names: string[] = [];
    for await (const [name] of folder.entries()) names.push(name);
    return names;
};

/**
 * Writes a proxy to proxies/: over the one it replaces, or under a name nothing has.
 *
 * @param root - The project folder.
 * @param name - The source's file name.
 * @param ply - The proxy.
 * @param replaces - The path of the proxy it replaces.
 * @returns Its path in the project folder.
 */
const writeProxy = async (root: FileSystemDirectoryHandle, name: string, ply: Uint8Array, replaces?: string) => {
    const proxies = await root.getDirectoryHandle(PROXIES, { create: true });
    let file = replaces?.split('/').pop();
    if (!file) {
        const taken = new Set(await entryNames(proxies));
        const stem = stemOf(name);
        for (let n = 1; !file; n++) {
            const candidate = `${n === 1 ? stem : `${stem}-${n}`}.ply`;
            if (!taken.has(candidate)) file = candidate;
        }
    }
    const writable = await (await proxies.getFileHandle(file, { create: true })).createWritable();
    await writable.write(ply as Uint8Array<ArrayBuffer>);
    await writable.close();
    return `${PROXIES}/${file}`;
};

const handleKey = (studio: { id: string }, record: SplatBuild) => `source:${studio.id}:${record.id}`;

/** Keeps a source's handle in this browser, for checking and building it later. */
const rememberSource = (studio: { id: string }, record: SplatBuild, handle: FileSystemFileHandle) =>
    remember(handleKey(studio, record), handle);

/** What a source is now: the file, or why Studio can't read it. */
type SourceCheck = { state: 'ok'; file: File; handle: FileSystemFileHandle } | { state: 'missing' | 'unchecked' };

/**
 * Reads a source as it is now. Without asking, a source this visit hasn't been given access to
 * is unchecked; asking (from a click) shows the browser's prompt.
 *
 * @param studio - The project.
 * @param record - The source.
 * @param ask - Whether to ask for access.
 * @returns The file, or why not.
 */
const checkSource = async (studio: { id: string }, record: SplatBuild, ask: boolean): Promise<SourceCheck> => {
    const handle = await recall<FileSystemFileHandle>(handleKey(studio, record)).catch(() => undefined);
    if (!handle) return { state: 'missing' };
    const options = { mode: 'read' as const };
    let permission = await handle.queryPermission(options);
    if (permission !== 'granted' && ask) permission = await handle.requestPermission(options);
    if (permission !== 'granted') return { state: 'unchecked' };
    try {
        return { state: 'ok', file: await handle.getFile(), handle };
    } catch (err) {
        if ((err as Error).name === 'NotFoundError') return { state: 'missing' };
        throw err;
    }
};

export type { OpenScene, ProjectSource, SourceCheck };
export {
    BUILD,
    checkSource,
    createProject,
    defaultCompression,
    isProject,
    openProject,
    plannedAsset,
    rememberSource,
    withProxies,
    writeProxy,
    writeStudio
};
