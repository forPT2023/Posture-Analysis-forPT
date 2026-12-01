const VERSION = '14.0.0-r2';
const CACHE_PREFIX = 'posture-analysis-';
const SHELL_CACHE = CACHE_PREFIX + 'shell-' + VERSION;
const MODEL_CACHE = CACHE_PREFIX + 'model-0.5.1675469404';
// Refreshed by npm run prepare-release when the release assets change.
const assetIntegrity = {
    "/css/style.css": "sha256-jak1CiAGEN1PYtW2XgLi9zkPD/o6/v4ccc3cZEskeJg=",
    "/css/camera-guide.css": "sha256-7ZZLMgeUcd/xOUTVWUNQvOAV6+Wq/B9hRpgrkF/YFwk=",
    "/css/image-crop.css": "sha256-wepSnLAab2r0QlzzamGcBPte9Q/sMGlnnc4qw2pehVg=",
    "/css/project-report.css": "sha256-uAmqlonTAkuwG3xPDQKXDPp5ZUwndPx2mLq+Y0NAwxc=",
    "/js/camera-guide.js": "sha256-+ODj4OAJTkpKmGLh4Pih52GlnirIoOSdJJXm2WDyHYQ=",
    "/js/landmark-editor.js": "sha256-L0hMhnNVvBP4o10FW7QtDXBtzP0EB3MuFdygmQLNyLk=",
    "/js/image-crop.js": "sha256-hhhFM6tA+Z1+HD1bEYuuWk+UEkBH0MsJBEeaaw2yPXE=",
    "/js/main.js": "sha256-tzZgdNTmBmkScqBKwiGC9yoEHizYPo0ZcdcsydCtxp8=",
    "/js/project-report.js": "sha256-lFLAfW1TbxzcPLPpPR54w3suYAcERuCeN0qGdjtibYk=",
    "/js/offline.js": "sha256-yGHBm2G2M86ZxrHDtHPl8JJ7/zcexwBWVM8a6fmmWjQ="
};
const versionedAssets = Object.keys(assetIntegrity).map(path => path + '?v=' + VERSION);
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

function makeShellRequest(path) {
    const url = new URL(path, self.location.origin);
    const integrity = versionedAssets.includes(path) ? assetIntegrity[url.pathname] : undefined;
    return new Request(url, { cache: 'reload', integrity });
}

async function loadReleasePage() {
    const response = await fetch(makeShellRequest('/'));
    const marker = '<meta name="app-release" content="' + VERSION + '">';
    if (!response.ok || !(await response.clone().text()).includes(marker)) {
        throw new Error('Release HTML does not match the service worker.');
    }
    return response;
}

self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(SHELL_CACHE);
        const releasePage = await loadReleasePage();
        await cache.addAll(shellAssets.filter(path => path !== '/').map(makeShellRequest));
        await cache.put('/', releasePage);
    })());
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

// Keep source files and HTML on the same verified release until its update is accepted.
async function navigationResponse() {
    const cache = await caches.open(SHELL_CACHE);
    const installedPage = await cache.match('/');
    if (installedPage) return installedPage;
    try {
        return await loadReleasePage();
    } catch (_) {
        return new Response('画面を準備できません。接続を確認して、もう一度お試しください。', {
            status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
    }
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
        event.respondWith(navigationResponse());
        return;
    }
    const key = url.pathname + url.search;
    if (shellAssets.includes(key)) {
        event.respondWith((async () => {
            const cached = await (await caches.open(SHELL_CACHE)).match(request);
            return cached || fetch(versionedAssets.includes(key) ? makeShellRequest(key) : request);
        })());
    }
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
