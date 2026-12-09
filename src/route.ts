// Studio's pages as paths, under the app's base: the start page, Convert, an experience (by its
// id in the recent list) and an experience's files being converted for it. The host serves the
// app's page for every path under the base.

type Route = { page: 'start' } | { page: 'convert' } | { page: 'experience'; id: string; convert: boolean };

const BASE = import.meta.env.BASE_URL;

const parseRoute = (pathname: string): Route => {
    const parts = (pathname.startsWith(BASE) ? pathname.slice(BASE.length) : '').split('/').filter(Boolean);
    if (parts.length === 1 && parts[0] === 'convert') return { page: 'convert' };
    if (
        parts[0] === 'experience' &&
        parts[1] &&
        (parts.length === 2 || (parts.length === 3 && parts[2] === 'convert'))
    ) {
        return { page: 'experience', id: decodeURIComponent(parts[1]), convert: parts.length === 3 };
    }
    return { page: 'start' };
};

const routePath = (route: Route) =>
    route.page === 'start'
        ? BASE
        : route.page === 'convert'
          ? `${BASE}convert`
          : `${BASE}experience/${encodeURIComponent(route.id)}${route.convert ? '/convert' : ''}`;

/**
 * Shows a page's path in the address bar: a new history entry, or in place of the current one.
 * The query goes, as it only opens a development scene.
 *
 * @param route - The page.
 * @param replace - Replace the current entry rather than add one.
 */
const showRoute = (route: Route, replace = false) => {
    const path = routePath(route);
    if (path === location.pathname && !location.search) return;
    if (replace) history.replaceState(null, '', path);
    else history.pushState(null, '', path);
};

export type { Route };
export { parseRoute, showRoute };
