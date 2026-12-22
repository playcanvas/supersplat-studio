# SuperSplat Studio

Set up gaussian splat experiences for the [SuperSplat viewer](https://github.com/playcanvas/supersplat-viewer): the look, the background, cameras, node transforms and animation, saved as the viewer's v3 `settings.json`.

Studio has no renderer of its own. It edits a v3 settings document and passes each edit to the viewer's `applySettings`, so the scene you edit has exactly the look visitors see. While editing, Studio places the view with its own camera and draws its widgets (cameras, paths, gizmos) with the viewer's engine; Play runs the experience in the same viewport, full window, as visitors get it, and Stop comes back to editing.

## Status

Early development. Today Studio:

- has a start page with an Experience group (New, Open and recent projects) and a Convert group (Convert files, and conversions to resume); Close goes back there;
- gives each page a url: `/` the start page, `/convert`, `/experience/<id>` for an experience (by its id in the recent list) and `/experience/<id>/convert` while files are converted for it. Back and forward move between them, leaving an experience as Close does; an experience's page reloaded or come back to offers to reopen its folder, as the browser asks for permission again. The host serves `index.html` for every path (`vite preview` does);
- keeps a project in step: each change is written to `build/settings.json` half a second after it's made, once the document is valid (while it isn't, the folder keeps the last valid version, and Close asks first). Undo and redo are the history; Discard puts `build/` back as it was when the project opened, removing the files Studio put in it. Close removes the files Studio put in `build/` that `settings.json` no longer uses, such as an import undone;
- starts a new experience as a project in a folder chosen, empty (a folder that holds one already opens instead); its first splat gives it a start camera from the view. A project folder holds `studio.json` (the sources splats are built from, and how each is compressed), `proxies/` (a light stand-in for each source) and `build/` (`settings.json` and the compressed splats: the experience as published, as is);
- in a project, takes a PLY as a source: it stays where it is, and a proxy of it is made in seconds (at most a million gaussians, those covering the most of the picture, grown to cover for the rest), which the viewer shows, editing and playing, until the splat is built. Build compresses each splat whose source or compression has changed since it was last built, into `build/`: to SOG, or above a million gaussians to streamed SOG unless the splat's inspector says otherwise. A source saved again (from the SuperSplat editor, say) is noticed when the project opens or Studio comes back to the front, and its proxy made again;
- shows the scene as a tree (nodes, and the splats, cameras and other elements on them) beside an inspector for the selection, edited as trees usually are: drag a node onto another to put it under it, or between two to place it beside them, and it keeps its place in the world; drag a camera or other element onto a node to move it there; double-click, F2 or Enter renames, Delete removes, right-click for the rest, and the arrow keys move through the tree and open and close nodes;
- converts splat files (.ply, .sog, .spz, .splat, .ksplat) to SOG or streamed SOG from the start screen's Convert files, with the project closed so the conversion has the GPU and memory to itself: one at a time into a chosen folder, a streamed SOG pausable and resumable (the start screen offers an unfinished one again after a reload). The conversion engine is superspl.at's (`src/convert/`, on `@playcanvas/splat-transform`);
- holds several splats: + Splat, or dropping files on the window, adds them. A PLY becomes a source and a SOG, SPZ or LCC2 is copied into `build/`. Building closes the project for Convert and reopens it with the results. Each splat goes on a node of its own, and any splat can be deleted;
- edits in a viewport of its own: an editor camera (left drag orbits, right drag looks around and W A S D Q E fly while it's held, middle or shift drag pans, the wheel dollies, double-click on a splat orbits the point clicked, F frames the selection), a frustum for each camera (the start camera in green), click to select (a camera's icon or frustum, else the node of the splat clicked; empty space clears it), each animated camera's path with its keys, each splat's bounds and a ground grid;
- moves and rotates the selected node or camera with gizmos (W move, E rotate), one undo step per drag;
- plays the experience (Play) over the whole window, from its start camera and start animations, with only Stop above it;
- adds and deletes nodes, adds cameras from the view, and live-edits the look, background, cameras and node transforms, with undo and redo (⌘Z, ⇧⌘Z);
- imports a published scene (a folder of `settings.json`, in any version, and the files it shows, as superspl.at serves them) as a new project: its files are copied into `build/`, the scene's own folder is left as it is, and the viewer migrates v1 and v2 settings to v3 as viewer 1.44.0 showed them, finishing once the splat has loaded with its bounds (the old viewer used them for the camera and animation it made up). Nothing is written until then;
- reads and writes only v3 that passes the viewer's strict check: a project whose `build/settings.json` isn't is refused, with the reason.

Opening a folder uses the File System Access API, so it needs a Chromium-based browser.

## Development

Studio depends on the viewer's v3 work, published as a beta of [supersplat-viewer](https://github.com/playcanvas/supersplat-viewer) (`@playcanvas/supersplat-viewer@2.0.0-beta.0`, from its `v3` branch). To work on the viewer alongside Studio, build a checkout of its `v3` branch with `npm run build` and `npm link` it into Studio.

```bash
npm install
npm run develop
```

| Script            |                                 |
| ----------------- | ------------------------------- |
| `npm run develop` | Start the dev server            |
| `npm run build`   | Type-check and build to `dist/` |
| `npm run lint`    | ESLint                          |
| `npm run fmt`     | Prettier check                  |

## Publishing

Pushing a version tag publishes the built app (`dist/`) to npm as `@playcanvas/supersplat-studio`, from the Publish workflow by npm's trusted publishing: `v0.1.0-beta.0` under the `beta` tag, `v0.1.0` under `latest`. The app is a static site; host it at the root of a domain, serving `index.html` for every path.

## License

MIT
