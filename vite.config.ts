import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
    plugins: [react()],
    resolve: {
        // the viewer is linked from a sibling checkout during development; one engine for both
        dedupe: ['playcanvas']
    },
    server: {
        port: 5180
    }
});
