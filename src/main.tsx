import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app';
import './index.css';

// development: conversions the browser tests drive, until the convert screen exists
if (import.meta.env.DEV) void import('./convert/dev-hooks').then(({ register }) => register());

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <App />
    </StrictMode>
);
