import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app/app';
import './index.css';

// development: conversions the browser checks drive directly, without the Convert page
if (import.meta.env.DEV) void import('./convert/dev-hooks').then(({ register }) => register());

// development: the UI kit's gallery, at /ui-kit, in place of Studio
const Gallery = lazy(() => import('./ui-kit/gallery').then((m) => ({ default: m.Gallery })));
const gallery = import.meta.env.DEV && location.pathname === `${import.meta.env.BASE_URL}ui-kit`;

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        {gallery ? (
            <Suspense>
                <Gallery />
            </Suspense>
        ) : (
            <App />
        )}
    </StrictMode>
);
