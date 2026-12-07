# SuperSplat Studio

Set up gaussian splat experiences for the [SuperSplat viewer](https://github.com/playcanvas/supersplat-viewer): the look, the background, cameras, node transforms and animation, saved as the viewer's v3 `settings.json`.

Studio has no renderer of its own. It edits a v3 settings document and passes each edit to the viewer's `applySettings`, so the scene you edit has exactly the look visitors see. While editing, Studio places the view with its own camera and draws its widgets (cameras, paths, gizmos) with the viewer's engine; Play runs the experience in the same viewport, full window, as visitors get it, and Stop comes back to editing.

## Status

Early development. Today Studio:

- opens a scene folder (`settings.json` in v1, v2 or v3), or a recent one, from the start screen; Close goes back there;
- keeps a folder project's folder in step: each change is written to `settings.json` half a second after it's made, once the document is valid (while it isn't, the folder keeps the last valid version, and Close asks first). Undo and redo are the history; Discard puts the folder back as it was when the project opened, removing the files Studio put in it. Close removes the files Studio put in the folder that `settings.json` no longer uses, such as an import undone. A project from a url can't be written: it downloads its `settings.json`;
- starts a new experience from a splat and a folder to keep it in (the splat file is copied in, or the folder's own is used), with a start camera from the view;
- shows the scene as a tree (nodes, and the splats, cameras and other elements on them) beside an inspector for the selection, edited as trees usually are: drag a node onto another to put it under it, or between two to place it beside them, and it keeps its place in the world; drag a camera or other element onto a node to move it there; double-click, F2 or Enter renames, Delete removes, right-click for the rest, and the arrow keys move through the tree and open and close nodes;
- converts splat files (.ply, .sog, .spz, .splat, .ksplat) to SOG or streamed SOG from the start screen's Convert files, with the project closed so the conversion has the GPU and memory to itself: one at a time into a chosen folder, a streamed SOG pausable and resumable (the start screen offers an unfinished one again after a reload), each result one click from a new experience. The conversion engine is superspl.at's (`src/convert/`, on `@playcanvas/splat-transform`);
- holds several splats: + Splat, or dropping files on the window, opens an import dialog where each file is used as is (copied into the project folder under a free name) or converted to SOG or streamed SOG; converting closes the project for Convert and reopens it with the results. Each splat goes on a node of its own, and a splat can be deleted, except the scene's last;
- edits in a viewport of its own: an editor camera (left drag orbits, right drag looks around and W A S D Q E fly while it's held, middle or shift drag pans, the wheel dollies, double-click on a splat orbits the point clicked, F frames the selection), a frustum for each camera (the start camera in green), click to select (a camera's icon or frustum, else the node of the splat clicked; empty space clears it), each animated camera's path with its keys, each splat's bounds and a ground grid;
- moves and rotates the selected node or camera with gizmos (W move, E rotate), one undo step per drag;
- plays the experience (Play) over the whole window, from its start camera and start animations, with only Stop above it;
- adds and deletes nodes, adds cameras from the view, and live-edits the look, background, cameras and node transforms, with undo and redo (⌘Z, ⇧⌘Z);
- writes v3. A v1 or v2 scene is written, on its first change, as viewer 1.44.0 showed it, including the camera and animation that viewer made up.

Opening a folder uses the File System Access API, so it needs a Chromium-based browser.

## Development

Studio depends on the viewer's v3 work, which is not released yet. During development it links a sibling checkout of [supersplat-viewer](https://github.com/playcanvas/supersplat-viewer) on its `v3` branch, built with `npm run build`:

```
playcanvas/
├── supersplat-viewer-v3/   # supersplat-viewer, v3 branch
└── supersplat-studio/      # this repo
```

```bash
npm install
npm run develop
```

| Script | |
| --- | --- |
| `npm run develop` | Start the dev server |
| `npm run build` | Type-check and build to `dist/` |
| `npm run lint` | ESLint |
| `npm run fmt` | Prettier check |

## License

MIT
