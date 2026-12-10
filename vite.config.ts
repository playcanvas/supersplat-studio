import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [react(), tailwindcss()],
    resolve: {
        // the viewer is linked from a sibling checkout during development; one engine for both
        dedupe: ['playcanvas']
    },
    // module workers: the conversion worker bundles splat-transform, whose dynamic imports need
    // code-splitting, which the default 'iife' worker format can't do
    worker: {
        format: 'es'
    },
    server: {
        port: 5180,
        // the viewer's own files (its decoders' wasm, fetched by url) are served from where
        // package.json links it, outside the project
        fs: {
            allow: ['.', '../supersplat-viewer-v3']
        }
    }
});
