import { validateSettings } from '@playcanvas/supersplat-viewer/settings';
import type { ExperienceSettingsV3, GsplatAsset, SceneBounds } from '@playcanvas/supersplat-viewer/settings';
import type { Mat4 } from 'playcanvas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { runFit } from '../convert/collision/run-collision';
import { plyCount, runProxy } from '../convert/proxy/run-proxy';
import { queue } from '../convert/queue';
import type { ConvertKind } from '../convert/queue';
import { pickAudio } from '../scene/audio-files';
import { fingerprintOf, fitSplats, generationOf } from '../scene/collision';
import type { CollisionState } from '../scene/collision';
import { collisionFiles, copyVoxelsIn, pickCollision, voxelBin } from '../scene/collision-files';
import type { CollisionFile } from '../scene/collision-files';
import { entryBytes, listFiles, removeEntry, writeText } from '../scene/folder';
import { pickMeshes } from '../scene/mesh-files';
import { addSplat, makeIds } from '../scene/ops';
import type { Placement, Scene } from '../scene/ops';
import {
    BUILD,
    checkSource,
    defaultCompression,
    openProject,
    plannedAsset,
    rememberSource,
    withProxies,
    writeProxy,
    writeStudio
} from '../scene/project';
import type { OpenScene } from '../scene/project';
import { pickSkybox, skyboxImage } from '../scene/skybox-files';
import { copyIn, pickSplats, splatFormat } from '../scene/splat-files';
import type { DocumentStore } from '../scene/store';
import { fileOf, isBuilt, proxyDrifted, proxyShares, sameStat, stateOf, statOf, upToDate } from '../scene/studio-file';
import type {
    CollisionBuild,
    CollisionSettings,
    Compression,
    SplatBuild,
    Stat,
    StudioState
} from '../scene/studio-file';

// What Studio writes must load in this viewer, so it passes the strict check
const validate = (doc: ExperienceSettingsV3) => {
    try {
        validateSettings(doc, { strict: true });
        return null;
    } catch (err) {
        return (err as Error).message;
    }
};

const serialize = (doc: ExperienceSettingsV3) => `${JSON.stringify(doc, null, 4)}\n`;

// settings.json is written this long after the last edit, so a drag is one write
const AUTOSAVE_MS = 500;

// The files and folders directly in the build folder that a document uses: the first part of each
// asset's url, and of a voxel asset's .bin beside it
const usedEntries = (doc: ExperienceSettingsV3 | null) =>
    new Set(
        Object.entries(doc?.assets ?? {}).flatMap(([table, list]) =>
            (Array.isArray(list) ? list : []).flatMap((asset: { url?: unknown }) =>
                typeof asset?.url === 'string'
                    ? (table === 'voxel' ? [asset.url, voxelBin(asset.url)] : [asset.url]).map(
                          (url) => url.split('/')[0]
                      )
                    : []
            )
        )
    );

/**
 * A project's session: build/ as it was when the project opened, which Discard puts back, and the
 * files Studio has put in it since.
 */
type Session = {
    /** settings.json as it was, or null when there was none (a new experience). */
    original: string | null;
    /** Files and folders directly in build/ that Studio created. */
    created: string[];
};

/** A project closed to build, which reopens with what was built. */
type Handover = {
    handle: FileSystemDirectoryHandle;
    name: string;
    /** Its id in the recent list, for the url. */
    id: string | null;
    /** The project's session, which carries on when it reopens. */
    session: Session;
    /** The builds' queue items. */
    ids: string[];
    /** Each build: its queue item, its record, and what it was built from. */
    builds: { id: string; record: string; stat: Stat; settings: Compression }[];
    /** The collision's generation: its queue item, its url, and what it's generated from, by index. */
    collision: { id: string; url: string; settings: CollisionSettings<number>; inputs: string } | null;
};

type SourceState = 'ok' | 'missing' | 'unchecked';

type ProjectHost = {
    store: DocumentStore;
    fail: (err: unknown) => void;
    say: (message: string | null) => void;
    /** Splats added, as one step: the scene with them, and the last one's node. */
    onAdded: (next: Scene, node: string) => void;
};

/**
 * The open project: its document's place on disk (kept in step as it changes), its studio.json,
 * its sources and their proxies, building, closing and discarding.
 *
 * @param host - The document store, and how to report errors, messages and splats added.
 * @returns The project's state, and what can be done with it.
 */
const useProject = ({ store, fail, say, onAdded }: ProjectHost) => {
    const { scene, reset } = store;
    const doc = scene?.doc ?? null;
    // the scene now, for work that finishes after an await
    const sceneRef = useRef(scene);
    useEffect(() => {
        sceneRef.current = scene;
    }, [scene]);

    const [opened, setOpened] = useState<OpenScene | null>(null);
    // the document build/settings.json holds: written, or as opened
    const [saved, setSaved] = useState<ExperienceSettingsV3 | null>(null);
    const [session, setSession] = useState<Session | null>(null);
    // studio.json, its references as the document's ids; the ref for work across awaits
    const [studio, setStudio] = useState<StudioState | null>(null);
    const studioRef = useRef<StudioState | null>(null);
    // studio.json as last written, or as read
    const studioWritten = useRef<string | null>(null);
    // what each source was found to be when last checked, by record id: absent until checked
    const [checks, setChecks] = useState<Record<string, SourceState>>({});
    // making proxies, in words, while it goes
    const [proxying, setProxying] = useState<string | null>(null);
    const [handover, setHandover] = useState<Handover | null>(null);
    // an imported scene's last migration step, waiting for the splat's bounds
    const [migrate, setMigrate] = useState<OpenScene['migrate'] | null>(null);
    // counts closings, so a write scheduled before one never happens after it
    const generation = useRef(0);

    // why the document can't be written, or null
    const error = useMemo(() => (doc ? validate(doc) : null), [doc]);
    // changes build/ doesn't have yet
    const dirty = doc !== saved;
    const folder = opened?.source.handle ?? null;

    // Takes an opened project. Its session starts here, or carries on from the one that closed it
    // to build
    const load = useCallback(
        (next: OpenScene, carried?: Session) => {
            setOpened(next);
            const ids = makeIds(next.document);
            const state = stateOf(next.studio, ids);
            studioRef.current = state;
            setStudio(state);
            studioWritten.current = JSON.stringify(next.studio);
            setChecks({});
            setMigrate(() => next.migrate ?? null);
            reset({ doc: next.document, ids });
            // a new experience isn't on disk until it's written
            setSaved(next.unsaved ? null : next.document);
            setSession(
                carried
                    ? { ...carried, created: [...carried.created, ...(next.created ?? [])] }
                    : { original: next.original ?? null, created: next.created ?? [] }
            );
        },
        [reset]
    );

    // Lets the project go: nothing is written for it after this
    const unload = useCallback(() => {
        generation.current++;
        setOpened(null);
        setMigrate(null);
        studioRef.current = null;
        setStudio(null);
        reset(null);
        setSaved(null);
        setSession(null);
    }, [reset]);

    // A change to studio.json, shown at once
    const updateStudio = useCallback((change: (s: StudioState) => StudioState) => {
        if (!studioRef.current) return;
        const next = change(studioRef.current);
        studioRef.current = next;
        setStudio(next);
    }, []);
    const updateSplat = (id: string, change: Partial<SplatBuild>) =>
        updateStudio((s) => ({
            ...s,
            builds: { ...s.builds, splats: s.builds.splats.map((r) => (r.id === id ? { ...r, ...change } : r)) }
        }));
    // how the project is shown while editing, which the experience doesn't hold
    const updateView = useCallback(
        (change: (view: StudioState['view']) => StudioState['view']) =>
            updateStudio((s) => ({ ...s, view: change(s.view) })),
        [updateStudio]
    );

    // studio.json is written as it changes, and as the nodes and elements it points at renumber:
    // its references as indices then, one write at a time, in order
    const studioWrites = useRef<Promise<unknown>>(Promise.resolve());
    const root = opened?.source.root ?? null;
    const docIds = scene?.ids ?? null;
    useEffect(() => {
        if (!root || !studio || !docIds) return;
        const file = fileOf(studio, docIds);
        const text = JSON.stringify(file);
        if (text === studioWritten.current) return;
        studioWritten.current = text;
        studioWrites.current = studioWrites.current.then(() => writeStudio(root, file)).catch(fail);
    }, [root, studio, docIds, fail]);

    // the document as the viewer shows it: a splat not built from its source as it is, its proxy
    const shownInitial = useMemo(() => opened && withProxies(opened.document, opened.studio), [opened]);
    const shown = useMemo(() => doc && studio && withProxies(doc, studio), [doc, studio]);

    // A generated collision's record, set whole, or its settings changed
    const setCollisionBuild = (record: CollisionBuild<string>) =>
        updateStudio((s) => ({ ...s, builds: { ...s.builds, collision: record } }));
    const updateCollision = (change: Partial<CollisionSettings<string>>) =>
        updateStudio((s) => {
            const record = s.builds.collision;
            return record
                ? {
                      ...s,
                      builds: { ...s.builds, collision: { ...record, settings: { ...record.settings, ...change } } }
                  }
                : s;
        });

    // A url in build/ for a generated collision's voxel pair that no file or asset has yet
    const freeCollisionUrl = async () => {
        const build = opened?.source.handle;
        const taken = new Set([
            ...(build ? await listFiles(build) : []),
            ...(doc?.assets.voxel ?? []).map((a) => a.url)
        ]);
        let stem = 'collision';
        for (let n = 2; taken.has(`${stem}.voxel.json`) || taken.has(`${stem}.voxel.bin`); n++) stem = `collision-${n}`;
        return `${stem}.voxel.json`;
    };

    // The box around the splats' gaussians, as the viewer shows them, that survive the cluster
    // filter from the seed: a generated collision's starting include volume, in its node's space
    const fitCollision = (splats: number[], space: Mat4, seed: number[]) =>
        root && shown ? runFit(root, fitSplats(shown, BUILD, splats, space), seed) : Promise.resolve(null);

    // What generating the collision would read now, and its fingerprint, while it's generated: the
    // document's structure (which the viewer's lacks until it's built) with the splats' files as the
    // viewer shows them
    const collisionBuild = useMemo(() => {
        const record = studio?.builds.collision;
        const collision = doc?.elements?.collision?.[0];
        const url = collision && 'voxel' in collision ? doc?.assets.voxel?.[collision.voxel]?.url : undefined;
        if (!doc || !shown || !studio || !docIds || !record || url !== record.url) return null;
        const read = { ...doc, assets: { ...doc.assets, gsplat: shown.assets.gsplat } };
        const found = generationOf(read, BUILD, fileOf(studio, docIds).builds.collision!.settings);
        return found && { record, generation: found, inputs: fingerprintOf(found) };
    }, [doc, shown, studio, docIds]);
    /** Where the generated collision stands: built from things as they are, out of date, never built; null when the collision isn't generated. */
    const collisionState: CollisionState | null = !collisionBuild
        ? null
        : upToDate(collisionBuild.record, collisionBuild.inputs)
          ? 'current'
          : collisionBuild.record.built
            ? 'stale'
            : 'unbuilt';
    const collisionDirty = collisionState === 'stale' || collisionState === 'unbuilt';

    // The collision's generation for Build: from the splats being built by then (read from their
    // outputs, which their asset urls name) and the rest as the viewer shows them; its record, by
    // index, to mark it built from that when the project reopens
    const collisionJob = (building: string[]) => {
        const record = studio?.builds.collision;
        if (!doc || !shown || !studio || !docIds || !record) return null;
        const gsplat = shown.assets.gsplat?.map((a, i) => {
            const own = doc.assets.gsplat![i];
            return building.includes(own.url) ? own : a;
        });
        const settings = fileOf(studio, docIds).builds.collision!.settings;
        const generation = generationOf({ ...doc, assets: { ...doc.assets, gsplat } }, BUILD, settings);
        if (!generation) return null;
        return {
            job: { generation, filename: `${BUILD}/${record.url}` },
            record: { url: record.url, settings, inputs: fingerprintOf(generation) }
        };
    };

    // the sources the document uses, and those whose splats need building
    const usedSources = useMemo(
        () =>
            studio && doc ? studio.builds.splats.filter((r) => doc.assets.gsplat?.some((a) => a.url === r.url)) : [],
        [studio, doc]
    );
    const unbuilt = usedSources.filter((r) => !isBuilt(r));

    // Splats joining the scene as it is by then, as one step
    const addAssets = (assets: GsplatAsset[], place?: Placement) => {
        let next = sceneRef.current;
        let id: string | null = null;
        for (const asset of assets) {
            if (!next) break;
            const added = addSplat(next, asset, place);
            next = added.scene;
            id = added.id;
        }
        if (!next || !id) return;
        onAdded(next, id);
        // the viewer doesn't reveal a scene it opened with no splats, even once one is added: the
        // first one starts it again, with the document (and project) as they are now
        const withSplats = next.doc;
        const project = studioRef.current;
        setOpened((o) =>
            o && !o.document.elements?.splat?.length
                ? {
                      ...o,
                      document: withSplats,
                      studio: project ? { ...o.studio, builds: fileOf(project, next.ids).builds } : o.studio
                  }
                : o
        );
    };

    // Splat files in a format the viewer reads as it is: each copied into build/ under a free name.
    // Files Studio can't add are named in a message
    const copySplats = async (files: (FileSystemFileHandle | File)[], place?: Placement) => {
        const source = opened?.source;
        if (!source) return;
        const skipped: string[] = [];
        const assets: GsplatAsset[] = [];
        try {
            for (const file of files) {
                const format = splatFormat(file.name);
                if (!format) {
                    skipped.push(file.name);
                    continue;
                }
                const url = await copyIn(source.handle, file);
                setSession((s) => s && { ...s, created: [...s.created, url] });
                assets.push({ name: url.replace(/\.[^.]+$/, ''), url, format });
            }
        } catch (err) {
            fail(err);
        }
        addAssets(assets, place);
        if (skipped.length) say(`Studio can't add ${skipped.join(', ')}: only .ply, .sog, .spz, .lcc2 and .gsaf files`);
    };

    // A proxy of a source as it is now, of its share of the budget, written over its old one or as
    // a new one
    const makeProxyOf = async (file: File, target: number, replaces?: string) => {
        const root = opened?.source.root;
        if (!root) throw new Error('No project is open');
        setProxying(`Making a proxy of ${file.name}`);
        try {
            const result = await runProxy(file, target, (done) =>
                setProxying(`Making a proxy of ${file.name}: ${Math.round(done * 100)}%`)
            );
            return { ...result, path: await writeProxy(root, file.name, result.ply, replaces) };
        } finally {
            setProxying(null);
        }
    };

    // Files coming into the project: a PLY is a source, kept where it is, shown by a proxy made now
    // (of its share of the budget, with the splats already there) and built later; a file in a
    // format the viewer reads as it is is copied into build/. Each joins on a node of its own (under
    // a parent), or on a node, in one undo step
    const addFiles = async (files: { file: File; handle: FileSystemFileHandle | null }[], place?: Placement) => {
        const source = opened?.source;
        if (!source || !studioRef.current) return;
        const plys = files.filter(({ file }) => file.name.toLowerCase().endsWith('.ply'));
        const others = files.filter((f) => !plys.includes(f));
        // a source is read again to check and build it, which takes its handle
        const refused = plys.filter((f) => !f.handle).map((f) => f.file.name);
        const sources = plys.flatMap(({ file, handle }) => (handle ? [{ file, handle }] : []));
        const assets: GsplatAsset[] = [];
        try {
            const counts = await Promise.all(sources.map(({ file }) => plyCount(file)));
            const shares = proxyShares(
                [...usedSources, ...counts.map((count, i) => ({ id: `new ${i}`, source: { count } }))],
                studioRef.current.proxyBudget
            );
            for (const [i, { file, handle }] of sources.entries()) {
                const target = shares.get(`new ${i}`)!;
                const proxy = await makeProxyOf(file, target);
                const compression = defaultCompression(proxy.sourceCount);
                const asset = await plannedAsset(source.handle, studioRef.current, file.name, compression);
                const record: SplatBuild = {
                    id: crypto.randomUUID(),
                    url: asset.url,
                    source: { name: file.name, ...statOf(file), count: proxy.sourceCount },
                    proxy: { path: proxy.path, target },
                    settings: compression,
                    built: null
                };
                await rememberSource(studioRef.current, record, handle);
                updateStudio((s) => ({ ...s, builds: { ...s.builds, splats: [...s.builds.splats, record] } }));
                assets.push(asset);
            }
        } catch (err) {
            fail(err);
        }
        addAssets(assets, place);
        if (others.length)
            await copySplats(
                others.map((f) => f.handle ?? f.file),
                place
            );
        if (refused.length) {
            say(
                `Studio can't keep track of ${refused.join(', ')}: add it with + › Splat from file, or drag it from Finder or Explorer`
            );
        }
    };

    // Files copied into build/ under free names, for sounds and meshes: each's url and a name for
    // its node. None when Studio couldn't (it says why)
    const copyFiles = async (files: (FileSystemFileHandle | File)[]) => {
        const source = opened?.source;
        if (!source) return [];
        const copied: { url: string; name: string }[] = [];
        try {
            for (const file of files) {
                const url = await copyIn(source.handle, file);
                setSession((s) => s && { ...s, created: [...s.created, url] });
                copied.push({ url, name: file.name.replace(/\.[^.]+$/, '') });
            }
        } catch (err) {
            fail(err);
        }
        return copied;
    };

    // Audio files picked, copied in as copyFiles does
    const pickAudioFiles = async () => {
        try {
            return await copyFiles(await pickAudio());
        } catch (err) {
            fail(err);
            return [];
        }
    };

    // Mesh files picked, copied in as copyFiles does
    const pickMeshFiles = async () => {
        try {
            return await copyFiles(await pickMeshes());
        } catch (err) {
            fail(err);
            return [];
        }
    };

    // A collision's files copied into build/: a mesh, or a voxel pair under one free name. Null
    // when they make no collision or Studio couldn't (it says why)
    const copyCollision = async (files: (FileSystemFileHandle | File)[]): Promise<CollisionFile | null> => {
        const source = opened?.source;
        if (!source) return null;
        try {
            const found = collisionFiles(await Promise.all(files.map((f) => (f instanceof File ? f : f.getFile()))));
            if (typeof found === 'string') {
                say(found);
                return null;
            }
            const names =
                found.kind === 'mesh'
                    ? [await copyIn(source.handle, found.file)]
                    : await copyVoxelsIn(source.handle, found.json, found.bin);
            setSession((s) => s && { ...s, created: [...s.created, ...names] });
            return { kind: found.kind, url: names[0] };
        } catch (err) {
            fail(err);
            return null;
        }
    };

    // A collision's files picked, copied in as copyCollision does
    const pickCollisionFile = async () => {
        try {
            const files = await pickCollision();
            return files.length ? await copyCollision(files) : null;
        } catch (err) {
            fail(err);
            return null;
        }
    };

    // A skybox image copied into build/ under a free name, a .hdr converted to an RGBP .webp
    // first: its url. Null when Studio couldn't (it says why)
    const copySkybox = async (source: FileSystemFileHandle | File): Promise<string | null> => {
        const folder = opened?.source?.handle;
        if (!folder) return null;
        try {
            const file = source instanceof File ? source : await source.getFile();
            const hdr = /\.hdr$/i.test(file.name);
            if (hdr) say(`Converting ${file.name} to a skybox…`);
            const url = await copyIn(folder, await skyboxImage(file));
            if (hdr) say(`Converted ${file.name} to ${url}`);
            setSession((s) => s && { ...s, created: [...s.created, url] });
            return url;
        } catch (err) {
            fail(err);
            return null;
        }
    };

    // A skybox image picked, copied in as copySkybox does
    const pickSkyboxFile = async () => {
        try {
            const handle = await pickSkybox();
            return handle ? await copySkybox(handle) : null;
        } catch (err) {
            fail(err);
            return null;
        }
    };

    // Splat files picked, added as addFiles does
    const pickAndAdd = async (place?: Placement) => {
        try {
            const handles = await pickSplats();
            if (!handles.length) return;
            await addFiles(
                await Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle }))),
                place
            );
        } catch (err) {
            fail(err);
        }
    };

    // A source found changed has its proxy made again, and its splat needs building; so does a
    // proxy whose share of the budget has drifted (rebalancing), as splats come and go. One Studio
    // can't read is marked. Without asking: a source this visit has no access to stays unchecked
    const checkSources = async (ask: boolean, rebalance = true) => {
        const project = studioRef.current;
        if (!project) return [];
        const shares = proxyShares(usedSources, project.proxyBudget);
        const found: { record: SplatBuild; file: File | null; handle: FileSystemFileHandle | null }[] = [];
        for (const record of usedSources) {
            const check = await checkSource(project, record, ask).catch(() => ({ state: 'missing' as const }));
            setChecks((c) => ({ ...c, [record.id]: check.state }));
            if (check.state !== 'ok') {
                found.push({ record, file: null, handle: null });
                continue;
            }
            let current = record;
            const share = shares.get(record.id) ?? record.proxy.target;
            if (!sameStat(statOf(check.file), record.source) || (rebalance && proxyDrifted(record, share))) {
                const proxy = await makeProxyOf(check.file, share, record.proxy.path);
                current = {
                    ...record,
                    source: { ...record.source, ...statOf(check.file), count: proxy.sourceCount },
                    proxy: { path: proxy.path, target: share }
                };
                updateSplat(record.id, current);
            }
            found.push({ record: current, file: check.file, handle: check.handle });
        }
        return found;
    };
    const checkRef = useRef(checkSources);
    useEffect(() => {
        checkRef.current = checkSources;
    });
    // when a project opens, as splats come and go (their shares change), and whenever Studio comes
    // back to the front (a source may have been saved from the editor meanwhile). One check at a
    // time: one asked for while another runs follows it
    const checking = useRef<'idle' | 'running' | 'again'>('idle');
    const usedKey = usedSources.map((r) => r.id).join();
    useEffect(() => {
        if (!opened) return;
        const check = () => {
            if (document.visibilityState !== 'visible') return;
            if (checking.current !== 'idle') {
                checking.current = 'again';
                return;
            }
            checking.current = 'running';
            void checkRef
                .current(false)
                .catch(fail)
                .finally(() => {
                    const again = checking.current === 'again';
                    checking.current = 'idle';
                    if (again) check();
                });
        };
        check();
        window.addEventListener('focus', check);
        return () => window.removeEventListener('focus', check);
    }, [opened, fail, usedKey]);

    // The document is written to build/settings.json shortly after each change, once it's valid.
    // Writes go one at a time, in order
    const writing = useRef<Promise<unknown>>(Promise.resolve());
    const write = useCallback(
        (handle: FileSystemDirectoryHandle, next: ExperienceSettingsV3) => {
            const done = writing.current.then(async () => {
                await writeText(handle, 'settings.json', serialize(next));
                setSaved(next);
            });
            writing.current = done.catch(fail);
            return done;
        },
        [fail]
    );
    useEffect(() => {
        if (!folder || !doc || error || doc === saved || migrate) return;
        const at = generation.current;
        const timer = setTimeout(() => {
            if (generation.current === at) void write(folder, doc);
        }, AUTOSAVE_MS);
        return () => clearTimeout(timer);
    }, [folder, doc, error, saved, migrate, write]);

    // Writes the document now rather than shortly; false when it's invalid (or an import not yet
    // migrated), so can't be
    const flush = async () => {
        await writing.current;
        if (!folder || !doc || doc === saved) return true;
        if (error || migrate) return false;
        await write(folder, doc);
        return true;
    };

    // Before closing: what's left is written, then the files Studio put in build/ that
    // settings.json doesn't use (an import undone, a splat deleted) are removed. Invalid last
    // changes aren't written. False when that failed, so the project should stay open
    const finish = async () => {
        const created = session?.created ?? [];
        try {
            await flush();
            const used = usedEntries(error ? saved : doc);
            if (folder) for (const name of created) if (!used.has(name)) await removeEntry(folder, name);
            return true;
        } catch (err) {
            fail(err);
            return false;
        }
    };

    // An imported scene's migration finished with the splat's bounds and a sequence's length: the
    // document as the old viewer showed it replaces the first step's, and is written
    const completeMigration = (loaded: { bounds: SceneBounds; gsafDuration?: number }) => {
        if (!migrate) return;
        setMigrate(null);
        // a fresh document, with fresh ids, which studio.json's references follow by index
        const doc = migrate(loaded);
        const ids = makeIds(doc);
        const before = sceneRef.current?.ids;
        if (studioRef.current && before) {
            studioRef.current = stateOf(fileOf(studioRef.current, before), ids);
            setStudio(studioRef.current);
        }
        reset({ doc, ids });
    };

    // What Discard removes: the files Studio put in build/, with their sizes
    const discardList = async () => {
        if (!folder || !session) return null;
        const names = [...new Set(session.created)];
        return Promise.all(names.map(async (name) => ({ name, bytes: await entryBytes(folder, name) })));
    };

    // Discard: the project lets go at once; settings.json goes back first, so it never names a file
    // that has gone, then Studio's files go. Resolves to the project reopened as it was, or null
    // for a new experience, which closes
    const discard = async () => {
        const handle = folder;
        const root = opened?.source.root;
        const was = session;
        if (!handle || !root || !was) return null;
        unload();
        await writing.current;
        if (was.original === null) await removeEntry(handle, 'settings.json');
        else await writeText(handle, 'settings.json', was.original);
        for (const name of new Set(was.created)) await removeEntry(handle, name);
        return was.original === null ? null : openProject(root);
    };

    // Build: each splat whose output isn't from its source as it is now, compressed as it is to be,
    // is queued for converting into build/. Sources are read again first, asking for access (from
    // the click). Resolves, once the builds are queued, to what to say about sources it couldn't
    // read: converting needs the whole machine, so the project is to close, and reopens with
    // finishBuild. Null when nothing was queued
    const startBuild = async (id: string | null) => {
        const source = opened?.source;
        if (!source || !studioRef.current) return null;
        say(null);
        // (proxies about to be replaced by their builds aren't rebalanced)
        const found = await checkSources(true, false);
        const unread = found.filter((f) => !f.file).map((f) => f.record.source.name);
        const toBuild = found.filter((f) => f.file && !isBuilt(f.record));
        const collision = collisionDirty ? collisionJob(toBuild.map((f) => f.record.url)) : null;
        if (!toBuild.length && !collision) {
            say(unread.length ? `Studio can't read ${unread.join(', ')}, so can't build it` : 'Everything is built');
            return null;
        }
        if (!(await flush())) {
            say(`Fix this first, so the project can be written before building: ${error}`);
            return null;
        }
        await studioWrites.current;
        const { ids } = queue.add(
            toBuild.map((f) => ({
                file: f.file!,
                handle: f.handle,
                kind: (f.record.settings.format === 'streamed-sog' ? 'streamed' : 'sog') as ConvertKind,
                folder: source.handle
            }))
        );
        // the collision last, from the splats as built
        const collisionId = collision && queue.addCollision(collision.job, source.root);
        setHandover({
            handle: source.root,
            name: source.name,
            id,
            session: session ?? { original: null, created: [] },
            ids: collisionId ? [...ids, collisionId] : ids,
            builds: toBuild.map((f, i) => ({
                id: ids[i],
                record: f.record.id,
                stat: statOf(f.file!),
                settings: f.record.settings
            })),
            collision: collision && collisionId ? { id: collisionId, ...collision.record } : null
        });
        return { message: unread.length ? `Studio can't read ${unread.join(', ')}, so is building the rest` : null };
    };

    // The project back from building: each splat built names its output, and the output it
    // replaces goes. Resolves to the project to open, its session, and what to say: what was
    // built, and what didn't finish, to build again
    const finishBuild = async () => {
        const back = handover;
        if (!back) return null;
        setHandover(null);
        const items = queue.getState().items.filter((item) => back.ids.includes(item.id));
        const unfinished = items.filter((item) => item.status !== 'done').map((item) => item.file.name);
        queue.removeAll(items.filter((item) => item.status !== 'paused').map((item) => item.id));
        const reopened = await openProject(back.handle);
        let document = reopened.document;
        let project = reopened.studio;
        const built: string[] = [];
        for (const b of back.builds) {
            const item = items.find((i) => i.id === b.id);
            const record: SplatBuild | undefined = project.builds.splats.find((r) => r.id === b.record);
            if (item?.status !== 'done' || !item.result || !record) continue;
            const url = item.result.path;
            if (record.url !== url) {
                const gsplat = document.assets.gsplat?.map((a) =>
                    a.url === record.url ? { ...a, url, format: b.settings.format } : a
                );
                document = { ...document, assets: { ...document.assets, gsplat } };
                const old = record.url.split('/')[0];
                if (old !== url.split('/')[0]) await removeEntry(reopened.source.handle, old);
            }
            const splats = project.builds.splats.map((r): SplatBuild =>
                r.id === record.id
                    ? { ...r, source: { ...r.source, ...b.stat }, url, built: { settings: b.settings, inputs: b.stat } }
                    : r
            );
            project = { ...project, builds: { ...project.builds, splats } };
            built.push(record.source.name);
        }
        const generated = back.collision && items.find((i) => i.id === back.collision!.id);
        let created = back.session.created;
        if (back.collision && generated?.status === 'done' && project.builds.collision?.url === back.collision.url) {
            const { url, settings, inputs } = back.collision;
            project = {
                ...project,
                builds: { ...project.builds, collision: { ...project.builds.collision, built: { settings, inputs } } }
            };
            created = [...created, url, voxelBin(url)];
            built.push('the collision');
        }
        await writeStudio(back.handle, project);
        const message = [
            built.length ? `Built ${built.join(', ')}` : '',
            unfinished.length ? `${unfinished.join(', ')} didn't finish building: Build again to retry` : ''
        ]
            .filter(Boolean)
            .join('. ');
        return {
            scene: {
                ...reopened,
                document,
                studio: project,
                unsaved: reopened.unsaved || document !== reopened.document
            },
            session: { ...back.session, created },
            message: message || null
        };
    };

    // leaving the page with changes not yet written asks first
    useEffect(() => {
        if (!opened || !dirty) return;
        const onBeforeUnload = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            // older browsers ask only when this is set
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', onBeforeUnload);
        return () => window.removeEventListener('beforeunload', onBeforeUnload);
    }, [opened, dirty]);

    return {
        opened,
        studio,
        session,
        checks,
        proxying,
        handover,
        error,
        dirty,
        shown,
        shownInitial,
        usedSources,
        unbuilt,
        collisionState,
        collisionDirty,
        migrating: !!migrate,
        completeMigration,
        load,
        unload,
        updateSplat,
        setCollisionBuild,
        updateCollision,
        freeCollisionUrl,
        fitCollision,
        updateView,
        addFiles,
        pickAndAdd,
        copyFiles,
        pickAudioFiles,
        pickMeshFiles,
        copyCollision,
        pickCollisionFile,
        copySkybox,
        pickSkyboxFile,
        finish,
        discardList,
        discard,
        startBuild,
        finishBuild
    };
};

export type { Session };
export { useProject };
