const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const mainSource = fs.readFileSync(path.join(root, 'js/main.js'), 'utf8');
const projectSource = fs.readFileSync(path.join(root, 'js/project-report.js'), 'utf8');
const beforeSrc = 'data:image/png;base64,QmVmb3Jl';
const afterSrc = 'data:image/png;base64,QWZ0ZXI=';
const badSrc = 'data:image/png;base64,QmFk';

function savedProject(overrides = {}) {
    const points = Array.from({ length: 33 }, () => ({ x: 0.4, y: 0.5, visibility: 0.8 }));
    const pose = { poseLandmarks: points.map(point => ({ ...point })), automaticLandmarks: points };
    pose.poseLandmarks[12] = { ...pose.poseLandmarks[12], x: 0.47, manuallyAdjusted: true };
    return {
        version: '2.0',
        reportTitle: '新しいレポート', patientName: 'テスト B', reportDate: '2026-12-01',
        beforeImage: beforeSrc, afterImage: afterSrc, beforePose: pose, afterPose: pose,
        plane: 'sagittal', layout: 'vertical', facingSide: 'right', cervicalModeEnabled: true,
        enableROM: true, showMetrics: false, showCervicalMetrics: false,
        showReferenceLine: false, showSagittalReference: false, lineWidth: 6,
        beforeColor: '#4caf50', afterColor: '#FF5722', previewZoomScale: 1.4,
        ...overrides
    };
}

function makeApp() {
    const elements = new Map();
    const downloads = [];
    const statuses = [];
    const stages = [];
    const revoked = [];
    const pendingImages = [];
    const hooks = { capturesCancelled: 0, resultsDrawn: 0, resultsInvalidated: 0 };
    let pendingBlob;
    const element = () => ({
        value: '', checked: false, textContent: '', style: { setProperty() {} }, dataset: {},
        classList: { add() {}, remove() {}, toggle() {} },
        removeAttribute() {}, setAttribute() {}, append() {}, remove() { this.removed = true; }
    });
    const button = () => ({ ...element(), click() { downloads.push({ filename: this.download, blob: pendingBlob }); } });
    const document = {
        body: { append(node) { if (node.className === 'report-export-stage') stages.push(node); } },
        addEventListener() {}, querySelector() { return {}; }, querySelectorAll() { return []; },
        getElementById(id) {
            if (!elements.has(id)) elements.set(id, element());
            return elements.get(id);
        },
        createElement(tag) { return tag === 'a' ? button() : element(); }
    };
    class TestImage {
        set src(value) {
            this.source = value;
            this.naturalWidth = 300;
            this.naturalHeight = 400;
            pendingImages.push(this);
            queueMicrotask(() => (value === badSrc ? this.onerror() : this.onload()));
        }
        get src() { return this.source; }
    }
    const context = vm.createContext({
        console: { log() {}, warn() {}, error() {} }, document,
        window: { jspdf: {} }, Image: TestImage, Blob,
        URL: { createObjectURL(blob) { pendingBlob = blob; return 'blob:test'; }, revokeObjectURL(url) { revoked.push(url); } },
        setTimeout(callback) { callback(); },
        analysisInProgress: false,
        testShowPreviewThumbnail() {}, testRefreshCaptureControls() {},
        testCancelPendingCaptureImages() { hooks.capturesCancelled++; },
        testInvalidateCaptureResults() { hooks.resultsInvalidated++; },
        getMeasurementModeLabel() { return '矢状面（右側面）・頸部後屈'; },
        MEASUREMENTS_NOTE: '写真上の参考値です。',
        recordStatus: (...args) => statuses.push(args),
        recordResults: () => hooks.resultsDrawn++
    });
    const run = source => vm.runInContext(source, context);
    run(mainSource);
    run(projectSource);
    run(`
        showStatus = recordStatus;
        showToast = recordStatus;
        displayResults = recordResults;
        showPreviewThumbnail = testShowPreviewThumbnail;
        refreshCaptureControls = testRefreshCaptureControls;
        cancelPendingCaptureImages = testCancelPendingCaptureImages;
        invalidateCaptureResults = testInvalidateCaptureResults;
    `);
    const field = id => document.getElementById(id);
    const load = (object, read = async () => JSON.stringify(object)) => {
        const input = { value: 'selected', files: [{ size: 100, text: read }] };
        context.loadEvent = { target: input };
        const promise = run('loadData(loadEvent)');
        assert.equal(input.value, '', 'same file is reselectable');
        return promise;
    };
    const reportCanvas = field('previewCanvas');
    const person = field('previewPatient');
    reportCanvas.style.transform = 'scale(1.4)';
    const clonedPerson = { textContent: 'テスト B' };
    const copyContext = { drawn: [], drawImage(...args) { this.drawn.push(args); } };
    const copyCanvas = { width: 0, height: 0, getContext: () => copyContext };
    const originalCanvas = { width: 80, height: 90 };
    const clone = { ...element(), person: clonedPerson,
        querySelector: () => clonedPerson,
        querySelectorAll: selector => selector === 'canvas' ? [copyCanvas] : [] };
    reportCanvas.cloneNode = () => clone;
    reportCanvas.querySelectorAll = () => [originalCanvas];
    return { context, run, field, load, person, clonedPerson, copyCanvas, copyContext, downloads, stages, statuses, revoked, pendingImages, hooks };
}

test('loading B updates the entire report and round-trips its settings and edited points', async () => {
    const app = makeApp();
    app.field('reportTitle').value = '古いレポート';
    app.field('patientName').value = 'テスト A';
    app.run('syncReportMetadata()');
    assert.equal(app.person.textContent, 'テスト A');
    await app.load(savedProject());
    assert.equal(app.person.textContent, 'テスト B');
    assert.equal(app.field('previewDate').textContent, '2026年12月1日');
    assert.equal(app.field('previewTitle').textContent, '新しいレポート');
    assert.match(app.field('previewMeasurementMode').textContent, /右側面/);
    assert.match(app.field('previewMeasurementMode').textContent, /肩–耳–目の角度/);
    assert.equal(app.field('sagittalModeCard').style.display, 'block');
    assert.equal(app.field('cervicalDetailSettings').style.display, 'block');
    assert.equal(app.field('showCervicalMetrics').checked, false);
    assert.equal(app.field('previewCanvas').style.transform, 'scale(1.4)');
    assert.equal(app.hooks.resultsDrawn, 1);
    app.run('saveData()');
    const archive = JSON.parse(await app.downloads[0].blob.text());
    assert.equal(archive.version, '2.0');
    assert.equal(archive.facingSide, 'right');
    assert.equal(archive.enableROM, true);
    assert.equal(archive.showSagittalReference, false);
    assert.equal(archive.beforePose.poseLandmarks[12].x, 0.47);
    assert.equal(archive.beforePose.poseLandmarks[12].manuallyAdjusted, true);
    assert.equal(archive.beforePose.automaticLandmarks[12].x, 0.4);
    assert.match(app.downloads[0].filename, /テスト B_20261201\.json$/);
});

test('draft with only a Before photo can be saved and reopened', async () => {
    const app = makeApp();
    await app.load(savedProject({ afterImage: null, beforePose: null, afterPose: null }));
    assert.equal(app.run('beforeImage.src'), beforeSrc);
    assert.equal(app.run('afterImage'), null);
    assert.equal(app.hooks.resultsDrawn, 0);
    app.run('saveData()');
    const archive = JSON.parse(await app.downloads[0].blob.text());
    assert.equal(archive.beforeImage, beforeSrc);
    assert.equal(archive.afterImage, null);
    assert.equal(archive.beforePose, null);
    const reopened = makeApp();
    await reopened.load(archive);
    assert.equal(reopened.run('beforeImage.src'), beforeSrc);
    assert.equal(reopened.run('afterImage'), null);
});

test('invalid files do not overwrite loaded images or metadata, even after one valid image decodes', async () => {
    const app = makeApp();
    await app.load(savedProject());
    await app.load(savedProject({ afterImage: badSrc, patientName: 'テスト C' }));
    assert.equal(app.run('afterImage.src'), afterSrc);
    assert.equal(app.field('patientName').value, 'テスト B');
    assert.equal(app.person.textContent, 'テスト B');
    assert.equal(app.hooks.resultsDrawn, 1);
    assert.equal(app.hooks.capturesCancelled, 1);
    assert.equal(app.statuses.at(-1)[1], 'error');
    const imagesBefore = app.pendingImages.length;
    await app.load(savedProject({ beforeImage: 'https://example.com/not-an-embedded-image.png' }));
    assert.equal(app.pendingImages.length, imagesBefore);
    await app.load(savedProject({ reportDate: '2026-02-30' }));
    assert.equal(app.pendingImages.length, imagesBefore);
});

test('earlier project loads can be superseded without overriding the latest state', async () => {
    const app = makeApp();
    let release;
    const reading = new Promise(resolve => { release = resolve; });
    const older = app.load(null, () => reading);
    await app.load(savedProject());
    release(JSON.stringify(savedProject({ patientName: 'テスト A' })));
    await older;
    assert.equal(app.person.textContent, 'テスト B');
    assert.equal(app.hooks.resultsDrawn, 1);
});

test('legacy projects get safe defaults and legacy drafts keep their photos', async () => {
    const app = makeApp();
    const { beforePose, afterPose } = savedProject();
    await app.load({ version: '1.0', reportTitle: '', patientName: '', reportDate: '',
        plane: 'frontal', layout: 'horizontal', beforeImage: beforeSrc, afterImage: afterSrc, beforePose, afterPose });
    assert.equal(app.run('facingSide'), 'left');
    assert.equal(app.run('enableAlignment'), true);
    assert.equal(app.field('previewTitle').textContent, 'ビフォーアフター');
    assert.equal(app.field('previewDate').textContent, '');
    await app.load({ version: '1.0', reportTitle: '下書き', patientName: '', reportDate: '',
        plane: 'frontal', layout: 'horizontal', beforeImage: beforeSrc, afterImage: afterSrc, beforePose: null, afterPose });
    assert.equal(app.run('beforeImage.src'), beforeSrc);
    assert.equal(app.run('beforePose'), null);
    assert.equal(app.hooks.resultsInvalidated, 1);
    assert.equal(app.hooks.resultsDrawn, 1);
});

test('export awaits encoding, omits the selected name in the report and filename, and cleans up after failures', async () => {
    const app = makeApp();
    await app.load(savedProject());
    let finishEncoding;
    let beginEncoding;
    const encodingStarted = new Promise(resolve => { beginEncoding = resolve; });
    app.context.html2canvas = async (sheet, options) => {
        assert.equal(sheet.person.textContent, '');
        assert.equal(options.width, 794);
        assert.equal(options.height, 1123);
        assert.equal(options.scale, 2);
        return {
            toBlob(callback, mime) {
                assert.equal(mime, 'image/png');
                finishEncoding = () => callback(new Blob(['encoded'], { type: mime }));
                beginEncoding();
            }
        };
    };
    const generating = app.run("exportDoc('png', {hideName: true})");
    await encodingStarted;
    assert.equal(app.statuses.at(-1)[1], 'analyzing');
    assert.equal(app.copyCanvas.width, 80);
    assert.equal(app.copyContext.drawn.length, 1);
    assert.equal(app.person.textContent, 'テスト B');
    assert.equal(app.field('previewCanvas').style.transform, 'scale(1.4)');
    finishEncoding();
    await generating;
    assert.equal(app.downloads[0].filename, '姿勢分析_20261201.png');
    assert.equal(app.downloads[0].blob.type, 'image/png');
    assert.equal(app.statuses.at(-1)[1], 'success');
    assert.equal(app.stages[0].removed, true);
    app.context.html2canvas = async () => { throw new Error('render failed'); };
    await app.run("exportDoc('jpg')");
    assert.equal(app.stages[1].removed, true);
    assert.equal(app.statuses.at(-1)[1], 'error');
    assert.equal(app.run('reportExportInProgress'), false);
    app.context.html2canvas = async () => ({ toBlob: callback => callback(null) });
    await app.run("exportDoc('jpg')");
    assert.equal(app.stages[2].removed, true);
    assert.equal(app.downloads.length, 1);
    assert.equal(app.statuses.at(-1)[1], 'error');
});

test('JPEG and PDF use the selected landscape A4 sheet and distinct output formats', async () => {
    const app = makeApp();
    await app.load(savedProject({ layout: 'horizontal' }));
    app.context.html2canvas = async (_sheet, options) => {
        assert.equal(options.width, 1123);
        assert.equal(options.height, 794);
        return {
            toBlob(callback, mime) {
                assert.equal(mime, 'image/jpeg');
                callback(new Blob(['JPEG'], { type: mime }));
            },
            toDataURL(mime) {
                assert.equal(mime, 'image/jpeg');
                return 'data:image/jpeg;base64,SlBFRw==';
            }
        };
    };
    const calls = [];
    app.context.window.jspdf.jsPDF = class TestPDF {
        constructor(options) { calls.push(options); }
        internal = { pageSize: { getWidth: () => 297, getHeight: () => 210 } };
        addImage(...image) { calls.push(image); }
        output(type) {
            assert.equal(type, 'blob');
            return new Blob(['PDF'], { type: 'application/pdf' });
        }
    };
    await app.run("exportDoc('jpg')");
    await app.run("exportDoc('pdf')");
    assert.equal(app.downloads[0].blob.type, 'image/jpeg');
    assert.equal(app.downloads[1].blob.type, 'application/pdf');
    assert.match(app.downloads[0].filename, /\.jpg$/);
    assert.match(app.downloads[1].filename, /\.pdf$/);
    assert.equal(calls[0].orientation, 'landscape');
    assert.equal(calls[0].format, 'a4');
    assert.deepEqual(calls[1].slice(1), ['JPEG', 0, 0, 297, 210]);
    assert.ok(app.stages.every(stage => stage.removed));
});
