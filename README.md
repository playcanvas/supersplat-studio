# SuperSplat Studio

Set up gaussian splat experiences for the [SuperSplat viewer](https://github.com/playcanvas/supersplat-viewer): the look, the background, cameras, node transforms and animation, saved as the viewer's v3 `settings.json`.

Studio has no renderer of its own. It edits a v3 settings document and passes each edit to the viewer's `applySettings`, so what you see while editing is exactly what visitors see.

## Status

Early development. Today Studio opens a scene folder, loads its `settings.json` (v2 or v3), shows it in the viewer, live-edits the look, cameras and node transforms, and saves v3.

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
