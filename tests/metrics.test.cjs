const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const mainScript = fs.readFileSync(path.join(__dirname, '../js/main.js'), 'utf8');
const editorScript = fs.readFileSync(path.join(__dirname, '../js/landmark-editor.js'), 'utf8');

function loadApp(elements = new Map()) {
    const body = {
        addEventListener() {},
        querySelector() { return {}; },
        getElementById: id => elements.get(id)
    };
    const scope = vm.createContext({ document: body, window: {}, console: { log() {} } });
    vm.runInContext(mainScript, scope);
    vm.runInContext(editorScript, scope);
    return scope;
}

function photo(points) {
    const result = [];
    for (const [index, x, y, visibility = 1] of points) {
        result[index] = { x, y, visibility };
    }
    return result;
}

function measure(scope, mode, before, after, first = { naturalWidth: 400, naturalHeight: 800 }, second = first) {
    Object.assign(scope, { before, after, first, second });
    return vm.runInContext(mode + '; calculateMetrics(before, after, first, second);', scope);
}

test('distance units are relative and angles use each photo aspect ratio', () => {
    const scope = loadApp();
    const before = photo([[0, .4, .2], [11, .2, .3], [12, .4, .4], [23, .3, .4], [24, .5, .5]]);
    const after = photo([[0, .4, .2], [11, .2, .2], [12, .4, .3], [23, .3, .4], [24, .5, .5]]);
    const [shoulder, , tilt, head] = measure(scope, 'selectedPlane = "frontal"', before, after,
        { naturalWidth: 400, naturalHeight: 800 }, { naturalWidth: 800, naturalHeight: 400 });
    assert.equal(shoulder.unit, '%');
    assert.equal(shoulder.axis, '画像高');
    assert.equal(shoulder.before.toFixed(1), '10.0');
    assert.equal(head.axis, '画像幅');
    assert.equal(head.before.toFixed(1), '10.0');
    assert.equal(tilt.before.toFixed(1), '26.6');
    assert.equal(tilt.after.toFixed(1), '45.0');
});

test('uncertain points withhold only dependent measurements', () => {
    const scope = loadApp();
    const before = photo([[0, .4, .2, .03], [11, .2, .3], [12, .4, .3], [23, .3, .5], [24, 1.1, .5]]);
    const after = photo([[0, .4, .2], [11, .2, .3], [12, .4, .3], [23, .3, .5], [24, .5, .5]]);
    const [shoulder, hip, tilt, head] = measure(scope, 'selectedPlane = "frontal"', before, after);
    assert.equal(shoulder.before, 0);
    assert.equal(hip.before, null);
    assert.equal(tilt.before, null);
    assert.equal(head.before, null);
    assert.equal(head.after.toFixed(1), '10.0');

    before[0].manuallyAdjusted = true;
    assert.equal(measure(scope, '', before, after)[3].before.toFixed(1), '10.0');
    before[0].y = -0.1;
    assert.equal(measure(scope, '', before, after)[3].before, null);
});

test('side-specific neck angles match image geometry and do not silently assume a neutral pose', () => {
    const scope = loadApp();
    const points = photo([[5, .4, .45], [8, .3, .5], [12, .3, .6]]);
    const mode = 'selectedPlane = "sagittal"; cervicalModeEnabled = true; facingSide = "right"; enableROM = true; enableAlignment = false';
    const [neck] = measure(scope, mode, points, points);
    assert.equal(neck.before.toFixed(1), '135.0');
    assert.equal(neck.label, '肩–耳–目の角度');
    assert.match(vm.runInContext('getMeasurementModeLabel()', scope), /右側面/);
    assert.equal(measure(scope, 'facingSide = "left"', points, points)[0].before, null);
    points[5].x = .3;
    points[5].y = .5;
    assert.equal(measure(scope, 'facingSide = "right"', points, points)[0].before, null);
});

test('missing ankle still permits side neck and trunk measures and keeps every row', () => {
    const scope = loadApp();
    const points = photo([[7, .4, .2], [11, .3, .3], [23, .4, .5], [25, .45, .7]]);
    const metrics = measure(scope, 'selectedPlane = "sagittal"; cervicalModeEnabled = false', points, points);
    assert.equal(metrics.length, 5);
    assert.equal(metrics[0].before, null);
    assert.equal(metrics[2].before, null);
    assert.equal(metrics[3].before.toFixed(1), '10.0');
    assert.equal(metrics[4].before.toFixed(1), '14.0');
    assert.ok(metrics.every(metric => !('status' in metric) && !('improved' in metric)));
});

test('the report shows both directions of change, neutral labels, and can hide measurements', () => {
    const area = { style: {}, innerHTML: '', replaceChildren() { this.innerHTML = ''; }, querySelector() {} };
    const scope = loadApp(new Map([['metricsArea', area]]));
    scope.subjectA = photo([[0, .39, .2], [11, .2, .3], [12, .4, .33], [23, .3, .5], [24, .5, .51]]);
    scope.subjectB = photo([[0, .4, .2], [11, .2, .3], [12, .4, .32], [23, .3, .5], [24, .5, .54]]);
    vm.runInContext(`
        beforeImage = afterImage = { naturalWidth: 400, naturalHeight: 800 };
        beforePose = { poseLandmarks: subjectA };
        afterPose = { poseLandmarks: subjectB };
        generateMetrics();
    `, scope);
    assert.match(area.innerHTML, /肩の高さ差[\s\S]*−1.0pt/);
    assert.match(area.innerHTML, /骨盤の高さ差[\s\S]*\+3.0pt/);
    assert.match(area.innerHTML, /体幹の左右傾き/);
    assert.match(area.innerHTML, /頭部の左右偏位/);
    assert.doesNotMatch(area.innerHTML, /改善|正常|\d\s*mm/);
    vm.runInContext('showMetrics = false; generateMetrics()', scope);
    assert.equal(area.style.display, 'none');
    assert.equal(area.innerHTML, '');
});

test('the editor uses the selected side and manual edit copies preserve automatic points', () => {
    const scope = loadApp();
    const list = vm.runInContext(`
        selectedPlane = 'sagittal'; facingSide = 'right'; cervicalModeEnabled = true; enableROM = true;
        getVisibleLandmarks();
    `, scope);
    assert.deepEqual(Array.from(list), [8, 5, 12]);
    scope.baseline = photo([[8, .3, .4, .1]]);
    const result = vm.runInContext(`
        editingLandmarks = {before: copyLandmarks(baseline)};
        selectedLandmarkIndex = 8;
        drawLandmarkEditor = () => {};
        moveSelectedLandmark(60, 40, {width: 100, height: 100});
        editingLandmarks.before[8];
    `, scope);
    assert.equal(result.manuallyAdjusted, true);
    assert.equal(result.x, .6);
    assert.equal(scope.baseline[8].x, .3);
    assert.equal(scope.baseline[8].manuallyAdjusted, undefined);
});

test('result summary separates smaller shoulder and larger pelvis gaps without hiding either', () => {
    const area = { style: {}, innerHTML: '', replaceChildren() { this.innerHTML = ''; }, querySelector() {} };
    const mobile = { hidden: true, innerHTML: '', replaceChildren() { this.innerHTML = ''; } };
    const scope = loadApp(new Map([['metricsArea', area], ['mobileChangeSummary', mobile]]));
    scope.subjectA = photo([[0, .3, .2], [11, .2, .3], [12, .4, .33], [23, .2, .5], [24, .4, .51]]);
    scope.subjectB = photo([[0, .3, .2], [11, .2, .3], [12, .4, .32], [23, .2, .5], [24, .4, .54]]);
    vm.runInContext(`
        beforeImage = afterImage = { naturalWidth: 400, naturalHeight: 800 };
        beforePose = { poseLandmarks: subjectA };
        afterPose = { poseLandmarks: subjectB };
        generateMetrics();
    `, scope);
    assert.match(area.innerHTML, /目安に近づいた 1項目・離れた 1項目・表示上は同じ 2項目/);
    assert.match(area.innerHTML, /肩の高さ差[^]*?−1.0pt[^]*?左右差が小さくなった/);
    assert.match(area.innerHTML, /骨盤の高さ差[^]*?\+3.0pt[^]*?左右差が大きくなった/);
    assert.equal(mobile.hidden, false);
    assert.match(mobile.innerHTML, /肩の高さ差[^]*?3.0% → 2.0%[^]*?左右差が小さくなった/);
    vm.runInContext('showMetrics = false; generateMetrics()', scope);
    assert.equal(mobile.hidden, true);
    assert.equal(mobile.innerHTML, '');
});

test('changes in knee or neck angles are descriptive and do not count as progress', () => {
    const scope = loadApp();
    const result = vm.runInContext(`
        const metric = { unit: '°', reading: 'angle', before: 149.9, after: 154.1 };
        const change = readMetricChange(metric, true);
        ({ area: generateMetricHTML({ ...metric, label: '膝の内角' }, change),
            summary: summarizeMetricChanges([metric], [change], true) });
    `, scope);
    assert.match(result.area, /\+4.2°[^]*角度が大きくなった/);
    assert.doesNotMatch(result.area, /toward|away/);
    assert.match(result.summary, /増減だけで改善を判定できません/);
});

test('different photo proportions hold the interpretation but preserve measurements', () => {
    const area = { style: {}, innerHTML: '', replaceChildren() { this.innerHTML = ''; }, querySelector() {} };
    const scope = loadApp(new Map([['metricsArea', area]]));
    scope.subjectA = photo([[0, .3, .2], [11, .2, .3], [12, .4, .33], [23, .2, .5], [24, .4, .51]]);
    scope.subjectB = photo([[0, .3, .2], [11, .2, .3], [12, .4, .32], [23, .2, .5], [24, .4, .54]]);
    vm.runInContext(`
        beforeImage = { naturalWidth: 400, naturalHeight: 800 };
        afterImage = { naturalWidth: 800, naturalHeight: 400 };
        beforePose = { poseLandmarks: subjectA };
        afterPose = { poseLandmarks: subjectB };
        generateMetrics();
    `, scope);
    assert.match(area.innerHTML, /撮影条件に差があるため、方向の判定を保留/);
    assert.match(area.innerHTML, /−1.0pt[^]*撮影条件を確認/);
    assert.doesNotMatch(area.innerHTML, /左右差が小さくなった|目安に近づいた/);
});
