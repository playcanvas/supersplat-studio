// Serves the scene folders Studio has open, so the viewer loads a folder's files from plain urls:
// <scope>__folder/<id>/<path>. Plain urls rather than blob: urls, because the engine resolves a
// streamed SOG's chunk files against its lod-meta.json url and picks each file's parser by its
// extension.
//
// The worker reads nothing itself: the read permission the user grants a folder belongs to the
// page, so each request is relayed to the Studio page that opened the folder, which reads the file
// and sends it back.

const TYPES = {
    json: 'application/json',
    webp: 'image/webp',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    mp3: 'audio/mpeg',
    ogg: 'audio/ogg',
    wav: 'audio/wav',
    glb: 'model/gltf-binary'
};

// Asks one page for a file: resolves to { file }, { error } or { missing } (not its folder)
const ask = (client, id, path) =>
    new Promise((resolve) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => resolve({ missing: true }), 10000);
        channel.port1.onmessage = (event) => {
            clearTimeout(timer);
            resolve(event.data);
        };
        client.postMessage({ type: 'studio-read', id, path }, [channel.port2]);
    });

const serve = async (clientId, id, path) => {
    // the page that made the request first, then any other Studio page
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const own = windows.find((c) => c.id === clientId);
    const candidates = own ? [own, ...windows.filter((c) => c !== own)] : windows;
    for (const client of candidates) {
        const reply = await ask(client, id, path);
        if (reply.missing) continue;
        if (reply.error) return new Response(reply.error, { status: 404 });
        const ext = path.split('.').pop().toLowerCase();
        return new Response(reply.file, {
            headers: {
                'Content-Type': TYPES[ext] ?? 'application/octet-stream',
                'Content-Length': String(reply.file.size),
                'Cache-Control': 'no-store'
            }
        });
    }
    return new Response('folder not open in any Studio page', { status: 404 });
};

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

// a page loaded without a controller (a hard reload) asks to be taken over
self.addEventListener('message', (event) => {
    if (event.data?.type === 'studio-claim') event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);
    const prefix = `${new URL(self.registration.scope).pathname}__folder/`;
    if (!url.pathname.startsWith(prefix)) return;
    const rest = url.pathname.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash < 0) return;
    event.respondWith(serve(event.clientId, rest.slice(0, slash), decodeURIComponent(rest.slice(slash + 1))));
});
