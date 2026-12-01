const PROJECT_FILE_VERSION = '2.0';
const MAX_PROJECT_BYTES = 96 * 1024 * 1024;
const REPORT_FORMATS = { pdf: 'PDF', png: 'PNG', jpg: 'JPG' };
const REPORT_EXPORT_BUTTONS = { pdf: 'exportPdfBtn', png: 'exportPngBtn', jpg: 'exportJpgBtn' };
let projectLoadGeneration = 0;
let requestedReportFormat = null;
let reportExportInProgress = false;

function setupProjectAndExportListeners() {
    const loadInput = document.getElementById('loadDataInput');
    document.getElementById('saveDataBtn').addEventListener('click', saveData);
    document.getElementById('loadDataBtn').addEventListener('click', () => loadInput.click());
    loadInput.addEventListener('change', loadData);

    for (const [format, id] of Object.entries(REPORT_EXPORT_BUTTONS)) {
        document.getElementById(id).addEventListener('click', () => requestReportExport(format));
    }
    const dialog = document.getElementById('reportExportDialog');
    document.getElementById('reportExportCancel').addEventListener('click', () => dialog.close());
    document.getElementById('reportExportHideName').addEventListener('change', updateReportExportName);
    document.getElementById('reportExportForm').addEventListener('submit', event => {
        event.preventDefault();
        const format = requestedReportFormat;
        const hideName = document.getElementById('reportExportHideName').checked;
        dialog.close();
        if (format) void exportDoc(format, { hideName });
    });
    dialog.addEventListener('close', () => {
        requestedReportFormat = null;
        document.getElementById('reportExportBefore').removeAttribute('src');
        document.getElementById('reportExportAfter').removeAttribute('src');
    });
}

function projectLandmarks(points) {
    if (!Array.isArray(points) || points.length !== 33) throw new Error('ランドマークの形式が異なります。');
    return points.map(point => {
        if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
            throw new Error('座標を読み込めませんでした。');
        }
        const result = { x: point.x, y: point.y };
        for (const property of ['z', 'visibility', 'presence']) {
            if (Number.isFinite(point[property])) result[property] = point[property];
        }
        if (point.manuallyAdjusted === true) result.manuallyAdjusted = true;
        return result;
    });
}

function projectPose(result) {
    const pose = { poseLandmarks: projectLandmarks(result?.poseLandmarks) };
    if (result.automaticLandmarks !== undefined) pose.automaticLandmarks = projectLandmarks(result.automaticLandmarks);
    return pose;
}

function readProjectSettings(data) {
    const version = data?.version;
    if (version !== '1.0' && version !== PROJECT_FILE_VERSION) {
        throw new Error('対応していないプロジェクト形式です。');
    }
    if (!['frontal', 'sagittal'].includes(data.plane) || !['horizontal', 'vertical'].includes(data.layout)) {
        throw new Error('撮影面または用紙設定が正しくありません。');
    }
    if (typeof data.reportTitle !== 'string' || typeof data.patientName !== 'string' || typeof data.reportDate !== 'string') {
        throw new Error('レポート情報を読み込めませんでした。');
    }
    if (data.reportDate && (!formatDate(data.reportDate) ||
        Number.isNaN(Date.parse(data.reportDate)) || new Date(data.reportDate).toISOString().slice(0, 10) !== data.reportDate)) {
        throw new Error('レポートの日付が正しくありません。');
    }
    const isEmbeddedImage = value => typeof value === 'string' && /^data:image\/[\w.+-]+;base64,[\da-z+/]+={0,2}$/i.test(value);
    const allowsMissingImage = version === PROJECT_FILE_VERSION;
    const hasValidImage = value => isEmbeddedImage(value) || (allowsMissingImage && value === null);
    if (!hasValidImage(data.beforeImage) || !hasValidImage(data.afterImage) ||
        (!data.beforeImage && !data.afterImage) ||
        (!data.beforeImage && data.beforePose !== null) || (!data.afterImage && data.afterPose !== null)) {
        throw new Error('プロジェクト内の画像を読み込めませんでした。');
    }

    const checkbox = (key, fallback = true) => typeof data[key] === 'boolean' ? data[key] : fallback;
    const color = (value, fallback) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value.toUpperCase() : fallback;
    const cervical = checkbox('cervicalModeEnabled', false);
    const rom = checkbox('enableROM', false);
    return {
        version,
        reportTitle: data.reportTitle,
        patientName: data.patientName,
        reportDate: data.reportDate,
        plane: data.plane,
        layout: data.layout,
        facingSide: data.facingSide === 'right' ? 'right' : 'left',
        cervicalModeEnabled: cervical,
        enableROM: rom,
        enableAlignment: !rom,
        showSkeleton: checkbox('showSkeleton'),
        showMetrics: checkbox('showMetrics'),
        showReferenceLine: checkbox('showReferenceLine'),
        showSagittalMarkers: checkbox('showSagittalMarkers'),
        showSagittalLines: checkbox('showSagittalLines'),
        showSagittalReference: checkbox('showSagittalReference'),
        showCervicalMetrics: checkbox('showCervicalMetrics'),
        lineWidth: Number.isInteger(data.lineWidth) && data.lineWidth >= 1 && data.lineWidth <= 6 ? data.lineWidth : DRAW_CONFIG.LINE_WIDTH,
        beforeColor: color(data.beforeColor, COLORS.BEFORE),
        afterColor: color(data.afterColor, COLORS.AFTER),
        previewZoomScale: Number.isFinite(data.previewZoomScale) ? Math.max(0.5, Math.min(2, data.previewZoomScale)) : 1,
        beforeImage: data.beforeImage,
        afterImage: data.afterImage,
        beforePose: data.beforePose === null ? null : projectPose(data.beforePose),
        afterPose: data.afterPose === null ? null : projectPose(data.afterPose)
    };
}

function reportFileBase(name, date) {
    const safeName = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 40);
    return ['姿勢分析', safeName, date.replaceAll('-', '')].filter(Boolean).join('_');
}

function downloadReportBlob(blob, filename) {
    if (!(blob instanceof Blob) || blob.size === 0) throw new Error('空のファイルは保存できません。');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    try {
        link.click();
    } finally {
        link.remove();
        // 一部のブラウザでは click 後に非同期で Blob を読み取る。
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
}

function saveData() {
    if ((!beforeImage && !afterImage) || analysisInProgress) {
        showToast('写真を選んでからプロジェクトを保存してください。', 'warning');
        return;
    }
    const report = getReportMetadata();
    try {
        const data = {
            version: PROJECT_FILE_VERSION,
            appVersion: APP_VERSION,
            savedAt: new Date().toISOString(),
            reportTitle: document.getElementById('reportTitle').value,
            patientName: document.getElementById('patientName').value,
            reportDate: report.date,
            plane: selectedPlane,
            layout: currentLayout,
            facingSide,
            cervicalModeEnabled,
            enableAlignment,
            enableROM,
            showSkeleton,
            showMetrics,
            showReferenceLine,
            showSagittalMarkers,
            showSagittalLines,
            showSagittalReference,
            showCervicalMetrics,
            lineWidth,
            beforeColor,
            afterColor,
            previewZoomScale,
            beforeImage: beforeImage?.src ?? null,
            afterImage: afterImage?.src ?? null,
            beforePose: beforePose ? projectPose(beforePose) : null,
            afterPose: afterPose ? projectPose(afterPose) : null
        };
        const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
        if (blob.size > MAX_PROJECT_BYTES) {
            showToast('画像が大きすぎて保存できません。画像を縮小して再分析してください。', 'error');
            return;
        }
        downloadReportBlob(blob, `${reportFileBase(report.name, report.date)}.json`);
        showToast('プロジェクトを保存しました。', 'success');
    } catch {
        showToast('プロジェクトを保存できませんでした。', 'error');
    }
}

function decodeProjectImage(src) {
    if (!src) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            if (image.naturalWidth && image.naturalHeight) resolve(image);
            else reject(new Error('画像の幅または高さが正しくありません。'));
        };
        image.onerror = () => reject(new Error('プロジェクト内の画像を読み込めませんでした。'));
        image.src = src;
    });
}

function cancelPendingProjectLoad() {
    projectLoadGeneration += 1;
}

async function loadData(event) {
    const input = event.target;
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    if (analysisInProgress) {
        showToast('分析が終わってからプロジェクトを開いてください。', 'warning');
        return;
    }
    if (file.size > MAX_PROJECT_BYTES) {
        showToast('プロジェクトの上限は96MBです。', 'error');
        return;
    }
    const generation = ++projectLoadGeneration;
    showStatus('プロジェクトを読み込み中…', 'analyzing');
    let data, before, after;
    try {
        data = readProjectSettings(JSON.parse(await file.text()));
        if (generation !== projectLoadGeneration) return;
        [before, after] = await Promise.all([decodeProjectImage(data.beforeImage), decodeProjectImage(data.afterImage)]);
    } catch {
        if (generation === projectLoadGeneration) {
            showStatus('プロジェクトを読み込めませんでした', 'error');
            showToast('対応するプロジェクトのJSONを選び直してください。現在の作業はそのままです。', 'error');
        }
        return;
    }
    if (generation !== projectLoadGeneration || analysisInProgress) return;

    // 値と両方の画像が有効だと確認できてから現在の作業を置き換える。
    cancelPendingCaptureImages();
    restoreProject(data, before, after);
    if (!data.beforePose || !data.afterPose) {
        if (!before || !after) updateAnalyzeButton();
        else showStatus('画像を読み込みました。姿勢の分析を開始してください。', 'info');
    } else {
        showStatus('プロジェクトを読み込みました', 'success');
    }
    if (data.version === '1.0' && data.plane === 'sagittal') {
        showToast('旧形式には撮影側面・頸部モードが保存されていません。確認して選び直してください。', 'info', 6500);
    }
}

function restoreProject(data, before, after) {
    selectedPlane = data.plane;
    currentLayout = data.layout;
    facingSide = data.facingSide;
    cervicalModeEnabled = data.cervicalModeEnabled;
    enableAlignment = data.enableAlignment;
    enableROM = data.enableROM;
    showSkeleton = data.showSkeleton;
    showMetrics = data.showMetrics;
    showReferenceLine = data.showReferenceLine;
    showSagittalMarkers = data.showSagittalMarkers;
    showSagittalLines = data.showSagittalLines;
    showSagittalReference = data.showSagittalReference;
    showCervicalMetrics = data.showCervicalMetrics;
    lineWidth = data.lineWidth;
    beforeColor = data.beforeColor;
    afterColor = data.afterColor;
    previewZoomScale = data.previewZoomScale;
    document.getElementById('reportTitle').value = data.reportTitle;
    document.getElementById('patientName').value = data.patientName;
    document.getElementById('reportDate').value = data.reportDate;

    beforeImage = before;
    afterImage = after;
    beforeOriginalImage = before;
    afterOriginalImage = after;
    beforeImageSrc = data.beforePose ? before.src : null;
    afterImageSrc = data.afterPose ? after.src : null;
    beforePose = data.beforePose;
    afterPose = data.afterPose;
    showPreviewThumbnail(before?.src, 'previewBefore');
    showPreviewThumbnail(after?.src, 'previewAfter');
    syncProjectControls();
    syncReportMetadata();
    updateAnalyzeButton();
    if (beforePose && afterPose) {
        for (const id of ['displaySettings', 'dataManagementSection', 'exportSection']) {
            document.getElementById(id).style.display = 'block';
        }
        displayResults();
        applyPreviewZoom();
        updatePreviewZoomDisplay();
    } else {
        invalidateCaptureResults();
    }
    refreshCaptureControls();
}

function syncProjectControls() {
    const radioValues = {
        plane: selectedPlane,
        sagittalMode: cervicalModeEnabled ? 'cervical' : 'fullBody',
        facingSide,
        cervicalMeasurement: enableROM ? 'rom' : 'alignment'
    };
    for (const [group, value] of Object.entries(radioValues)) {
        document.querySelectorAll(`input[name="${group}"]`).forEach(radio => {
            radio.checked = radio.value === value;
        });
    }
    const checks = { showSkeleton, showMetrics, showReferenceLine, showSagittalMarkers,
        showSagittalLines, showSagittalReference, showCervicalMetrics };
    for (const [id, checked] of Object.entries(checks)) document.getElementById(id).checked = checked;
    document.getElementById('lineWidth').value = lineWidth;
    document.getElementById('lineWidthValue').textContent = `${lineWidth}px`;
    document.querySelectorAll('.color-btn').forEach(button => {
        const selectedColor = button.dataset.target === 'before' ? beforeColor : afterColor;
        button.classList.toggle('active', button.dataset.color === selectedColor);
    });
    const sagittal = selectedPlane === 'sagittal';
    const cervical = sagittal && cervicalModeEnabled;
    document.getElementById('sagittalModeCard').style.display = sagittal ? 'block' : 'none';
    document.getElementById('cervicalDetailSettings').style.display = cervical ? 'block' : 'none';
    document.getElementById('sagittalAnalysisGroup').style.display = cervical ? 'block' : 'none';
    updateLayoutButtons();
}

function requestReportExport(format) {
    if (reportExportInProgress || analysisInProgress || !beforePose || !afterPose || !beforeImage || !afterImage) return;
    const dialog = document.getElementById('reportExportDialog');
    if (dialog.open) return;
    requestedReportFormat = format;
    const report = getReportMetadata();
    document.getElementById('reportExportTitle').textContent = report.title;
    document.getElementById('reportExportDate').textContent = formatDate(report.date) || '未入力';
    document.getElementById('reportExportMode').textContent = report.mode;
    document.getElementById('reportExportBefore').src = beforeImage.src;
    document.getElementById('reportExportAfter').src = afterImage.src;
    document.getElementById('reportExportHideName').checked = false;
    document.getElementById('reportExportConfirm').textContent = `${REPORT_FORMATS[format]}を保存`;
    updateReportExportName();
    dialog.showModal();
}

function updateReportExportName() {
    const hideName = document.getElementById('reportExportHideName').checked;
    const displayedName = hideName ? '氏名を省略' : getReportMetadata().name || '未入力';
    document.getElementById('reportExportName').textContent = displayedName;
}

function createReportExportStage(preview, width, height, hideName) {
    const stage = document.createElement('div');
    stage.className = 'report-export-stage';
    stage.setAttribute('aria-hidden', 'true');
    const sheet = preview.cloneNode(true);
    if (hideName) sheet.querySelector('#previewPatient').textContent = '';
    sheet.removeAttribute('id');
    sheet.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'));
    sheet.classList.add('report-export-sheet');
    sheet.style.setProperty('--report-width', `${width}px`);
    sheet.style.setProperty('--report-height', `${height}px`);
    const originals = preview.querySelectorAll('canvas');
    sheet.querySelectorAll('canvas').forEach((canvas, index) => {
        const original = originals[index];
        canvas.width = original.width;
        canvas.height = original.height;
        canvas.getContext('2d').drawImage(original, 0, 0);
    });
    stage.append(sheet);
    document.body.append(stage);
    return { stage, sheet };
}

function makeReportImageBlob(canvas, format) {
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    return new Promise((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob?.size) resolve(blob);
            else reject(new Error('画像を生成できませんでした。'));
        }, mime, 0.95);
    });
}

async function exportDoc(format, { hideName = false } = {}) {
    const preview = document.getElementById('previewCanvas');
    if (!preview || !beforePose || !afterPose || reportExportInProgress || analysisInProgress) return;
    if (!Object.hasOwn(REPORT_FORMATS, format)) return;
    reportExportInProgress = true;
    const buttons = Object.values(REPORT_EXPORT_BUTTONS).map(id => document.getElementById(id));
    buttons.forEach(button => { button.setAttribute('aria-busy', 'true'); });
    const vertical = currentLayout === 'vertical';
    const width = vertical ? 794 : 1123;
    const height = vertical ? 1123 : 794;
    let stage;
    try {
        syncReportMetadata();
        const report = getReportMetadata();
        const filename = `${reportFileBase(hideName ? '' : report.name, report.date)}.${format}`;
        showStatus(`${REPORT_FORMATS[format]}を生成中…`, 'analyzing');
        const exportView = createReportExportStage(preview, width, height, hideName);
        stage = exportView.stage;
        const canvas = await html2canvas(exportView.sheet, {
            width, height, scale: 2,
            windowWidth: Math.max(width, 1200), windowHeight: height,
            scrollX: 0, scrollY: 0,
            backgroundColor: '#ffffff', logging: false
        });
        let blob;
        if (format === 'pdf') {
            const pdf = new window.jspdf.jsPDF({ orientation: vertical ? 'portrait' : 'landscape', unit: 'mm', format: 'a4' });
            pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0,
                pdf.internal.pageSize.getWidth(), pdf.internal.pageSize.getHeight());
            blob = pdf.output('blob');
        } else {
            blob = await makeReportImageBlob(canvas, format);
        }
        downloadReportBlob(blob, filename);
        showStatus(`${REPORT_FORMATS[format]}を生成しました`, 'success');
    } catch {
        showStatus('レポートを生成できませんでした', 'error');
        showToast('出力に失敗しました。時間をおいてもう一度お試しください。', 'error');
    } finally {
        stage?.remove();
        buttons.forEach(button => { button.removeAttribute('aria-busy'); });
        reportExportInProgress = false;
    }
}
