const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = path => fs.readFileSync(new URL(path, 'file://' + __dirname + '/'), 'utf8');
const source = read('../js/main.js');

function loadMain() {
    const elements = new Map();
    const element = id => {
        if (!elements.has(id)) elements.set(id, { style: {}, setAttribute() {} });
        return elements.get(id);
    };
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} },
        document: {
            addEventListener() {}, getElementById: element, querySelector: () => ({}),
            createElement: () => ({ getContext: () => ({ drawImage() {} }) })
        },
        window: { addEventListener() {} },
        setTimeout, clearTimeout
    });
    vm.runInContext(source, context);
    return context;
}

test('report date starts on the correct day at midnight in Tokyo', () => {
    const context = loadMain();
    assert.equal(vm.runInContext("todayForReport(new Date('2026-11-30T15:00Z'))", context), '2026-12-01');
    assert.equal(vm.runInContext("todayForReport(new Date('2026-11-30T14:59Z'))", context), '2026-11-30');
});

test('analysis ignores extra clicks and waits for both snapshots', async () => {
    const context = loadMain();
    let finishBefore;
    let finishAfter;
    const sent = [];
    context.beforeDone = new Promise(resolve => { finishBefore = resolve; });
    context.afterDone = new Promise(resolve => { finishAfter = resolve; });
    context.record = value => sent.push(value);
    vm.runInContext(`
        beforeImage = { src: 'A' }; afterImage = { src: 'B' }; pose = {};
        cancelPendingProjectLoad = () => {}; refreshCaptureControls = () => {};
        showStatus = () => {}; displayResults = () => {}; updateCaptureQuality = () => {};
        detectPose = image => { record(image.src); return image.src === 'A' ? beforeDone : afterDone; };
    `, context);
    const result = vm.runInContext('analyzePose()', context);
    await vm.runInContext('analyzePose()', context);
    assert.deepEqual(sent, ['A']);
    finishBefore({ poseLandmarks: [{ x: .4 }] });
    for (let i = 0; i < 5; i++) await Promise.resolve();
    assert.deepEqual(sent, ['A', 'B']);
    assert.equal(vm.runInContext('beforePose', context), null);
    finishAfter({ poseLandmarks: [{ x: .5 }] });
    await result;
    assert.equal(vm.runInContext('beforePose.poseLandmarks[0].x', context), .4);
    assert.equal(vm.runInContext('afterPose.poseLandmarks[0].x', context), .5);
    assert.equal(vm.runInContext('analysisInProgress', context), false);
});

test('offline cache covers actual script and stylesheet URLs and all model files', () => {
    const sw = read('../sw.js');
    const html = read('../index.html');
    const origin = 'https://example.test';
    const scope = {
        self: { addEventListener() {} },
        URL, Response, Request, AbortController, setTimeout, clearTimeout
    };
    vm.createContext(scope);
    vm.runInContext(sw, scope);
    const { shell, model } = vm.runInContext('({ shell: shellAssets, model: modelAssets })', scope);
    const inputURLs = Array.from(html.matchAll(/<(?:link|script)\b[^>]+(?:href|src)="([^"]+)"/g), match => new URL(match[1], origin));
    for (const url of inputURLs) {
        assert.equal(url.origin, origin, url.href);
        assert.ok(shell.includes(url.pathname + url.search), url.href);
    }
    for (const url of [...shell, ...model]) {
        const path = new URL(url, origin).pathname;
        assert.ok(fs.existsSync(new URL('..' + (path === '/' ? '/index.html' : path), 'file://' + __dirname + '/')), path);
    }
});

test('offline model preparation is recorded after all required assets are stored', async () => {
    const listeners = {};
    const cached = new Set();
    const origin = 'https://example.test';
    const scope = {
        self: { location: { origin }, addEventListener(name, listener) { listeners[name] = listener; } },
        URL, Request, Response, AbortController, setTimeout, clearTimeout,
        caches: { open: async () => ({
            match: async path => cached.has(path) ? new Response('cached') : undefined,
            addAll: async paths => { for (const path of paths) cached.add(path); }
        }) }
    };
    vm.createContext(scope);
    vm.runInContext(read('../sw.js'), scope);
    async function send(type) {
        let completion;
        let result;
        listeners.message({
            data: { type: type },
            ports: [{ postMessage(value) { result = value; } }],
            waitUntil(task) { completion = task; }
        });
        await completion;
        return result;
    }
    assert.equal((await send('OFFLINE_STATUS')).ready, false);
    assert.equal((await send('PREPARE_OFFLINE')).ready, true);
    cached.delete('/libs/mediapipe/pose_landmark_full.tflite');
    assert.equal((await send('OFFLINE_STATUS')).ready, false);
});

test('service worker rejects an old HTML release and accepts a matched shell only', async () => {
    const listeners = {};
    const origin = 'https://example.test';
    const cached = new Map();
    const precached = [];
    let page = '<html>previous release</html>';
    const scope = {
        self: { location: { origin }, addEventListener(name, listener) { listeners[name] = listener; } },
        URL, Request, Response,
        fetch: async () => new Response(page),
        caches: { open: async () => ({
            match: async key => cached.get(key),
            addAll: async requests => { precached.push(...requests); },
            put: async (key, response) => cached.set(key, await response.text())
        }) }
    };
    vm.createContext(scope);
    vm.runInContext(read('../sw.js'), scope);
    const runInstall = () => {
        let installed;
        listeners.install({ waitUntil(task) { installed = task; } });
        return installed;
    };
    await assert.rejects(runInstall(), /Release HTML does not match/);
    assert.equal(precached.length, 0);
    page = read('../index.html');
    await runInstall();
    assert.equal(cached.get('/'), page);
    const main = precached.find(request => new URL(request.url).pathname === '/js/main.js');
    assert.ok(main.integrity.startsWith('sha256-'));
    assert.equal(main.cache, 'reload');
});

test('HTML and service worker use matching release IDs and actual asset hashes', () => {
    const { createHash } = require('node:crypto');
    const html = read('../index.html');
    const scope = vm.createContext({ self: { addEventListener() {} } });
    vm.runInContext(read('../sw.js'), scope);
    const { version, integrity } = vm.runInContext('({ version: VERSION, integrity: assetIntegrity })', scope);
    assert.ok(html.includes('<meta name="app-release" content="' + version + '">'));
    for (const [path, digest] of Object.entries(integrity)) {
        const file = fs.readFileSync(new URL('..' + path, 'file://' + __dirname + '/'));
        assert.equal(digest, 'sha256-' + createHash('sha256').update(file).digest('base64'), path);
        assert.ok(html.includes(path.slice(1) + '?v=' + version + '" integrity="' + digest + '"'), path);
    }
    assert.equal(Object.keys(integrity).length, [...html.matchAll(/\?v=[^"]+" integrity="/g)].length);
});
