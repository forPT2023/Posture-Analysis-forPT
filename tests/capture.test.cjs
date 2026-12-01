const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = join(__dirname, '..');

function loadSource(filename, globals = {}) {
    const context = vm.createContext({ ...globals });
    vm.runInContext(readFileSync(join(root, filename), 'utf8'), context, { filename });
    return context;
}

function checkBounds(crop, width, height) {
    const epsilon = 1e-8;
    assert.ok(crop.x >= -epsilon && crop.y >= -epsilon);
    assert.ok(crop.x + crop.width <= width + epsilon);
    assert.ok(crop.y + crop.height <= height + epsilon);
    assert.ok(Math.abs(crop.width / crop.height - 3 / 4) < epsilon);
}

test('camera preview and captured frame have the same centered 3:4 crop', () => {
    const scope = loadSource('js/camera-guide.js', { window: {} });
    for (const [width, height] of [[1920, 1080], [1080, 1920], [200, 200]]) {
        const frame = vm.runInContext('getCameraFrame(' + width + ', ' + height + ')', scope);
        checkBounds(frame, width, height);
        assert.ok(Math.abs(frame.x + frame.width / 2 - width / 2) < 1e-8);
        assert.ok(Math.abs(frame.y + frame.height / 2 - height / 2) < 1e-8);
    }
});

function cameraFixture(getUserMedia) {
    const timers = new Map();
    let timerId = 0;
    const globals = {
        window: { removeEventListener() {} },
        navigator: { mediaDevices: { getUserMedia } },
        setTimeout(callback, delay) {
            const id = ++timerId;
            timers.set(id, { callback, delay });
            return id;
        },
        clearTimeout(id) { timers.delete(id); }
    };
    const scope = loadSource('js/camera-guide.js', globals);
    const camera = new scope.window.CameraGuide('after', {});
    const video = new EventTarget();
    video.readyState = 0;
    video.videoWidth = 0;
    video.videoHeight = 0;
    Object.assign(camera, {
        active: true, video, status: {}, retryButton: {}, captureButton: {},
        modal: { open: true, close() { this.open = false; }, remove() {} }
    });
    return { camera, video, timers };
}

test('a frame received after cancelling permission does not start the camera', async () => {
    let grant;
    let stopped = 0;
    const { camera, video, timers } = cameraFixture(() => new Promise(resolve => { grant = resolve; }));
    const ready = camera.startCamera();
    await Promise.resolve();
    assert.equal(typeof grant, 'function');
    camera.close();
    grant({ getTracks: () => [{ stop: () => stopped++ }] });
    await ready;
    await Promise.resolve();

    assert.equal(stopped, 1);
    assert.equal(camera.stream, null);
    assert.equal(video.srcObject, null);
    assert.equal(timers.size, 0);
});

test('a camera with no playable frame times out, releases tracks and allows retry', async () => {
    let stopped = 0;
    const { camera, video, timers } = cameraFixture(async () => ({
        getTracks: () => [{ stop: () => stopped++ }]
    }));
    const ready = camera.startCamera();
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(video.srcObject);
    const timer = [...timers.values()].find(entry => entry.delay === 7000);
    assert.ok(timer);
    timer.callback();
    await ready;

    assert.equal(stopped, 1);
    assert.equal(video.srcObject, null);
    assert.equal(camera.captureButton.disabled, true);
    assert.equal(camera.retryButton.hidden, false);
    assert.match(camera.status.textContent, /再試行/);
    assert.equal(timers.size, 0);
});

test('natural-coordinate crop survives viewport resize and all drag corners remain within the image', () => {
    const style = {};
    let display = { width: 400, height: 300 };
    const area = {
        style, focus() {}, setPointerCapture() {}, releasePointerCapture() {},
    };
    const image = { naturalWidth: 1600, naturalHeight: 1200, getBoundingClientRect: () => display };
    const context = loadSource('js/image-crop.js', { area, image });
    vm.runInContext('cropModalState = { crop: getInitialCrop(1600, 1200), area, image }; refreshCropArea();', context);
    const start = { ...style };
    context.gesture = { button: 0, pointerId: 2, clientX: 0, clientY: 10, target: { dataset: {} }, preventDefault() {} };
    vm.runInContext('startCropDrag(gesture)', context);
    display = { width: 300, height: 225 };
    vm.runInContext('moveCropDrag({ pointerId: 2, clientX: 150, clientY: 100 })', context);
    assert.deepEqual(style, start);
    assert.equal(vm.runInContext('cropModalState.drag', context), null);

    for (const dimensions of [[1600, 1200], [1200, 1600], [300, 400], [140, 67]]) {
        const [width, height] = dimensions;
        context.start = vm.runInContext('getInitialCrop(' + width + ', ' + height + ')', context);
        for (const corner of ['nw', 'ne', 'sw', 'se']) {
            for (const [dx, dy] of [[10000, 10000], [-10000, -10000], [0, 0], [450, -200], [-300, 200]]) {
                const crop = vm.runInContext(
                    'resizeCropRect(start, "' + corner + '", ' + [dx, dy, width, height].join(',') + ')', context);
                checkBounds(crop, width, height);
            }
        }
    }
});

test('cancel never applies an image; explicit skip accepts the currently decoded source', () => {
    const accepted = [];
    const image = { onload() {}, onerror() {}, removeAttribute() { assert.equal(this.onerror, null); } };
    const modal = { open: true, close() { this.open = false; } };
    const accept = source => accepted.push(source);
    const context = loadSource('js/image-crop.js', { image, modal, accept });

    vm.runInContext('cropModalState = { modal, image, callback: accept }; closeCropModal();', context);
    assert.deepEqual(accepted, []);
    assert.equal(modal.open, false);
    modal.open = true;
    vm.runInContext('cropModalState = { modal, image, callback: accept }; closeCropModal("data:image/jpeg;base64,try");', context);
    assert.deepEqual(accepted, ['data:image/jpeg;base64,try']);
});

test('a rejected replacement preserves the current pair; a successful replacement hides old results', async () => {
    const elements = new Map();
    const toasts = [];
    const pending = [];
    function element(id) {
        if (!elements.has(id)) {
            elements.set(id, {
                style: {}, classList: { toggle() {} }, setAttribute() {},
                querySelector: () => null,
                replaceChildren() { this.replaced = true; },
                appendChild() {}
            });
        }
        return elements.get(id);
    }
    const context = loadSource('js/main.js', {
        console: { log() {}, warn() {}, error() {} },
        document: { addEventListener() {}, querySelector: () => ({}), getElementById: element, createElement: () => ({}) },
        window: { addEventListener() {} },
        Image: class {
            set src(source) {
                this.source = source;
                pending.push(this);
            }
            get src() { return this.source; }
        },
        captureToast: message => toasts.push(message)
    });
    vm.runInContext('showToast = captureToast; beforeImage = {src:"first"}; afterImage = {src:"second"}; beforePose = {}; afterPose = {};', context);
    element('reportContent').style.display = 'flex';
    let operation = vm.runInContext('processUploadedImage("broken", "before")', context);
    pending.shift().onerror();
    await operation;
    assert.equal(toasts.length, 1);
    assert.equal(element('reportContent').style.display, 'flex');
    assert.equal(vm.runInContext('beforeImage.src', context), 'first');

    operation = vm.runInContext('processUploadedImage("new", "before")', context);
    const image = pending.shift();
    image.naturalWidth = 1600;
    image.naturalHeight = 1200;
    image.onload();
    await operation;
    assert.equal(element('reportContent').style.display, 'none');
    assert.equal(element('exportSection').style.display, 'none');
    assert.equal(vm.runInContext('beforeImage.src', context), 'new');
    assert.equal(vm.runInContext('beforePose', context), null);
    assert.equal(vm.runInContext('Boolean(afterPose)', context), true);
});
