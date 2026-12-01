const VERSION = '14.0.0';
const CACHE_PREFIX = 'posture-analysis-';
const SHELL_CACHE = CACHE_PREFIX + 'shell-' + VERSION;
const MODEL_CACHE = CACHE_PREFIX + 'model-0.5.1675469404';
const versionedAssets = [
    '/css/style.css',
    '/css/camera-guide.css',
    '/css/image-crop.css',
    '/css/project-report.css',
    '/js/camera-guide.js',
    '/js/landmark-editor.js',
    '/js/image-crop.js',
    '/js/main.js',
    '/js/project-report.js',
    '/js/offline.js'
].map(path => path + '?v=' + VERSION);
const shellAssets = ['/', '/manifest.json',
    '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
    '/images/frontal_icon.jpeg', '/images/sagittal_icon.jpeg', '/images/demo-posture.jpg',
    '/libs/fontawesome/css/fontawesome.min.css', '/libs/fontawesome/css/solid.min.css',
    '/libs/fontawesome/webfonts/fa-solid-900.woff2', '/libs/fontawesome/webfonts/fa-solid-900.ttf',
    '/libs/mediapipe/pose.js', '/libs/mediapipe/camera_utils.js', '/libs/mediapipe/drawing_utils.js',
    '/libs/html2canvas.min.js', '/libs/jspdf.umd.min.js', ...versionedAssets
];
const modelAssets = [
    'pose_web.binarypb',
    'pose_landmark_full.tflite',
    'pose_solution_packed_assets.data',
    'pose_solution_packed_assets_loader.js',
    'pose_solution_simd_wasm_bin.data',
    'pose_solution_simd_wasm_bin.js',
    'pose_solution_simd_wasm_bin.wasm',
    'pose_solution_wasm_bin.js',
    'pose_solution_wasm_bin.wasm'
].map(file => '/libs/mediapipe/' + file);

self.addEventListener('install', event => {
    event.waitUntil(caches.open(SHELL_CACHE).then(cache =>
        cache.addAll(shellAssets.map(path => new Request(path, { cache: 'reload' })))
    ));
});

self.addEventListener('activate', event => {
    event.waitUntil((async () => {
        for (const name of await caches.keys()) {
            if (name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE && name !== MODEL_CACHE) {
                await caches.delete(name);
            }
        }
        await self.clients.claim();
    })());
});

// A navigation uses the latest release online and the installed shell offline.
async function navigationResponse(request) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
        const response = await fetch(request, { signal: controller.signal });
        if (response.ok) return response;
    } catch (_) {
        // Serve the installed shell if the network cannot be reached.
    } finally {
        clearTimeout(timer);
    }
    return (await (await caches.open(SHELL_CACHE)).match('/')) ||
        new Response('オフラインです。接続できるときにページを開いてください。', {
            status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
}

async function assetResponse(request, cacheName) {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.status === 200) {
        try {
            await cache.put(request, response.clone());
        } catch (_) {
            // Quota failure should not interrupt an online analysis.
        }
    }
    return response;
}

self.addEventListener('fetch', event => {
    const { request } = event;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;
    if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
        event.respondWith(navigationResponse(request));
        return;
    }
    const key = url.pathname + url.search;
    if (shellAssets.includes(key)) event.respondWith(assetResponse(request, SHELL_CACHE));
    if (modelAssets.includes(key)) event.respondWith(assetResponse(request, MODEL_CACHE));
});

async function missingModelAssets(cache) {
    const status = await Promise.all(modelAssets.map(async path => ({
        path, present: Boolean(await cache.match(path))
    })));
    return status.filter(asset => !asset.present).map(asset => asset.path);
}

self.addEventListener('message', event => {
    const message = event.data?.type;
    if (message === 'SKIP_WAITING') {
        event.waitUntil(self.skipWaiting());
        return;
    }
    const port = event.ports[0];
    if (!port || !['OFFLINE_STATUS', 'PREPARE_OFFLINE'].includes(message)) return;
    event.waitUntil((async () => {
        try {
            const cache = await caches.open(MODEL_CACHE);
            const missing = await missingModelAssets(cache);
            if (message === 'PREPARE_OFFLINE' && missing.length) await cache.addAll(missing);
            port.postMessage({ ready: (await missingModelAssets(cache)).length === 0 });
        } catch (_) {
            port.postMessage({ ready: false, failed: true });
        }
    })());
});
