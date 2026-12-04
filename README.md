# SuperSplat Studio

Set up gaussian splat experiences for the [SuperSplat viewer](https://github.com/playcanvas/supersplat-viewer): the look, the background, cameras, node transforms and animation, saved as the viewer's v3 `settings.json`.

Studio has no renderer of its own. It edits a v3 settings document and passes each edit to the viewer's `applySettings`, so what you see while editing is exactly what visitors see.

## Status

Early development. Today Studio:

- opens a scene folder (`settings.json` in v1, v2 or v3), or a recent one from the welcome screen or the toolbar;
- starts a new experience from a folder with a splat in it, or a splat file it copies in, with a start camera from the view;
- shows the scene as a tree (nodes, and the splat, cameras and other elements on them) beside an inspector for the selection;
- adds, deletes and reparents nodes, adds cameras from the view, and live-edits the look, background, cameras and node transforms, with undo and redo (⌘Z, ⇧⌘Z);
- saves v3. A v1 or v2 scene saves as viewer 1.44.0 showed it, including the camera and animation that viewer made up.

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
