// 姿勢分析アプリ forPT

// ========================================
// 定数定義
// ========================================

// アプリケーション設定
const APP_VERSION = '14.0.0';
const DEBUG_MODE = false; // 本番環境ではfalse

const MEASUREMENTS_NOTE = '写真上の参考値です。撮影条件が異なる場合は単純に比較できません。';

// 色定義
const COLORS = {
    BEFORE: '#2196F3',  // 青
    AFTER: '#F44336',   // 赤
    HIGHLIGHT: 'rgba(255, 193, 7, 0.3)', // 黄色（半透明）
    REFERENCE: 'rgba(255, 215, 0, 1.0)'  // 金色
};

// 描画設定
const DRAW_CONFIG = {
    LINE_WIDTH: 2,
    MARKER_RADIUS: 5,
    VISIBILITY_THRESHOLD: 0.3
};

// MediaPipe設定
const MEDIAPIPE_CONFIG = {
    MODEL_COMPLEXITY: 1,
    SMOOTH_LANDMARKS: false,
    MIN_DETECTION_CONFIDENCE: 0.3,  // 元の値に戻す
    MIN_TRACKING_CONFIDENCE: 0.3    // 元の値に戻す
};

// ========================================
// グローバル変数
// ========================================

// デバッグログ関数 (開発モードのみ出力)
function debug(...args) {
    if (DEBUG_MODE) {
        console.log(...args);
    }
}

// エラーログ関数 (常に出力)
function logError(...args) {
    console.error(...args);
}

// スタートアップログ
if (DEBUG_MODE) {
    console.log('🔧 デバッグモード: 有効');
} else {
    console.log(`姿勢分析アプリ v${APP_VERSION} 起動`);
}

let selectedPlane = 'frontal'; // 'frontal' または 'sagittal'
let beforeImage = null;
let afterImage = null;
let beforePose = null;
let afterPose = null;

// 高解像度画像保持用（エクスポート品質向上のため）
let beforeOriginalImage = null;  // 元画像（リサイズ前）
let afterOriginalImage = null;   // 元画像（リサイズ前）
let currentLayout = 'horizontal'; // 'horizontal' または 'vertical'
let showSkeleton = true;
let showMetrics = true;
let showReferenceLine = true;
let lineWidth = DRAW_CONFIG.LINE_WIDTH;
let beforeColor = COLORS.BEFORE;
let afterColor = COLORS.AFTER;

// 矢状面分析設定（矢状面モード選択時のみ有効）
let facingSide = 'left'; // 'left' または 'right'（デフォルト: 左側面）
let cervicalModeEnabled = false; // 頸部モードの有効/無効（初期値: false = 全身姿勢モード）
let enableAlignment = true; // 頸部モードを選択した場合の初期値
let enableROM = false; // 後屈可動域測定モード（初期値: false）
let showSagittalMarkers = true; // マーカー表示
let showSagittalLines = true; // 測定線表示
let showSagittalReference = true; // 基準線表示
let showCervicalMetrics = true; // 頸部モードの数値データ表示（初期値: true）

// A4プレビュー用ZOOM変数
let previewZoomScale = 1.0; // A4プレビュー全体のズーム倍率

// 姿勢検出キャッシュ（同じ画像なら再検出しない）
let beforeImageSrc = null;
let afterImageSrc = null;

// 画像編集用の変数
let editingImage = null;
let editingType = null; // 'before' or 'after'
let imageTransform = {
    scale: 1.0,
    rotation: 0,
    x: 0,
    y: 0
};

// ランドマーク編集用の変数
let editingLandmarks = null;
let editingTab = 'before'; // 'before' or 'after'
let originalLandmarks = null;

let pose = null;
let analysisInProgress = false;
let startingSample = false;

function todayForReport(date = new Date()) {
    const parts = new Intl.DateTimeFormat('ja-JP', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(date);
    const value = type => parts.find(part => part.type === type).value;
    return [value('year'), value('month'), value('day')].join('-');
}

document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('reportDate').value = todayForReport();
    syncReportMetadata();
    setupEventListeners();
    setupProjectStart();
});

function createPoseEngine() {
    if (typeof Pose !== 'function') throw new Error('分析モデルを読み込めません。接続を確認し、ページを開き直してください。');
    const engine = new Pose({ locateFile: file => new URL('/libs/mediapipe/' + file, window.location.origin).href });
    engine.setOptions({
        modelComplexity: MEDIAPIPE_CONFIG.MODEL_COMPLEXITY,
        smoothLandmarks: MEDIAPIPE_CONFIG.SMOOTH_LANDMARKS,
        enableSegmentation: false,
        minDetectionConfidence: MEDIAPIPE_CONFIG.MIN_DETECTION_CONFIDENCE,
        minTrackingConfidence: MEDIAPIPE_CONFIG.MIN_TRACKING_CONFIDENCE
    });
    return engine;
}

function resetAnalysisProject() {
    cancelPendingProjectLoad();
    selectedPlane = 'frontal';
    facingSide = 'left';
    cervicalModeEnabled = false;
    enableAlignment = true;
    enableROM = false;
    currentLayout = 'horizontal';
    showSkeleton = true;
    showMetrics = true;
    showReferenceLine = true;
    showSagittalMarkers = true;
    showSagittalLines = true;
    showSagittalReference = true;
    showCervicalMetrics = true;
    lineWidth = DRAW_CONFIG.LINE_WIDTH;
    beforeColor = COLORS.BEFORE;
    afterColor = COLORS.AFTER;
    document.getElementById('reportTitle').value = 'ビフォーアフター';
    document.getElementById('patientName').value = '';
    document.getElementById('reportDate').value = todayForReport();
    setCaptureImages(null, null);
    updateCaptureQuality();
    resetPreviewZoom();
    syncProjectControls();
    syncReportMetadata();
}

function mayReplaceProject() {
    const hasWork = Boolean(beforeImage || afterImage || document.getElementById('patientName').value ||
        document.getElementById('reportTitle').value !== 'ビフォーアフター');
    return !hasWork || window.confirm('今の作業を閉じます。保存していない変更は失われます。続けますか？');
}

function setupProjectStart() {
    const newButton = document.getElementById('newAnalysisBtn');
    const sampleButton = document.getElementById('sampleAnalysisBtn');
    newButton.addEventListener('click', () => {
        if (analysisInProgress || startingSample || !mayReplaceProject()) return;
        resetAnalysisProject();
        document.getElementById('uploadAreaBefore').focus();
    });
    sampleButton.addEventListener('click', async () => {
        if (analysisInProgress || startingSample || !mayReplaceProject()) return;
        startingSample = true;
        sampleButton.disabled = true;
        newButton.disabled = true;
        const originalBefore = beforeImage;
        const originalAfter = afterImage;
        try {
            const response = await fetch('/images/demo-posture.jpg');
            if (!response.ok) throw new Error('サンプル写真を読み込めませんでした。');
            const blob = await response.blob();
            const dataURL = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error('サンプル写真を読み込めませんでした。'));
                reader.readAsDataURL(blob);
            });
            const image = await readCaptureImage(dataURL);
            if (analysisInProgress || beforeImage !== originalBefore || afterImage !== originalAfter) return;
            resetAnalysisProject();
            document.getElementById('reportTitle').value = '姿勢比較サンプル';
            syncReportMetadata();
            setCaptureImages(image, image);
            await analyzePose();
            if (beforePose && afterPose) {
                showToast('サンプルでは同じ写真を使い、比較画面を確認できます。', 'info');
                document.querySelector('.preview-area').scrollIntoView({ block: 'start' });
            }
        } catch (_) {
            showStatus('サンプルを読み込めませんでした。接続を確認して、もう一度お試しください。', 'error');
        } finally {
            startingSample = false;
            sampleButton.disabled = false;
            newButton.disabled = false;
        }
    });
}

// ========================================
// イベントリスナー設定（分割版）
// ========================================

// メイン関数: すべてのイベントリスナーを設定
function setupEventListeners() {
    console.log('⚙️ イベントリスナー設定開始');
    setupBasicInfoListeners();
    setupPlaneSelectionListeners();
    setupImageUploadListeners();
    setupAnalysisListeners();
    setupPreviewZoomControls();
    console.log('✅ イベントリスナー設定完了');
}

// 基本情報（タイトル・患者名・日付）のイベントリスナー
function setupBasicInfoListeners() {
    const titleInput = document.getElementById('reportTitle');
    const titlePreview = document.getElementById('previewTitle');
    if (titleInput && titlePreview) {
        titleInput.addEventListener('input', () => {
            titlePreview.textContent = titleInput.value || 'ビフォーアフター';
        });
    }
    
    const nameInput = document.getElementById('patientName');
    const namePreview = document.getElementById('previewPatient');
    if (nameInput && namePreview) {
        nameInput.addEventListener('input', () => {
            namePreview.textContent = nameInput.value || '氏名';
        });
    }
    
    const dateInput = document.getElementById('reportDate');
    const datePreview = document.getElementById('previewDate');
    if (dateInput && datePreview) {
        dateInput.addEventListener('change', () => {
            datePreview.textContent = formatDate(dateInput.value);
        });
    }
}

// 面選択（前額面・矢状面）のイベントリスナー
function setupPlaneSelectionListeners() {
    document.querySelectorAll('input[name="plane"]').forEach(radio => {
        radio.addEventListener('change', () => {
            if (!radio.checked) return;
            selectedPlane = radio.value;
            syncProjectControls();
            updateDisplay();
        });
    });

    document.querySelectorAll('input[name="sagittalMode"]').forEach(radio => {
        radio.addEventListener('change', () => {
            if (!radio.checked) return;
            cervicalModeEnabled = radio.value === 'cervical';
            syncProjectControls();
            updateDisplay();
        });
    });
}

// 画像の選択・撮影・差し替え
function setupImageUploadListeners() {
    for (const type of ['before', 'after']) {
        const label = type === 'before' ? 'Before' : 'After';
        const chooser = document.getElementById('fileInput' + label);
        const choose = document.getElementById('uploadArea' + label);
        if (!chooser || !choose) continue;
        choose.addEventListener('click', () => chooser.click());
        chooser.addEventListener('change', event => {
            handleImageUpload(event.target.files[0], type);
            event.target.value = '';
        });
        document.getElementById('removeImage' + label)?.addEventListener('click', () => {
            if (captureInteractionLocked()) return;
            if (type === 'before') setCaptureImages(null, afterImage);
            else setCaptureImages(beforeImage, null);
            choose.focus();
        });
        document.getElementById('enableCameraGuide' + label)?.addEventListener('click', () => {
            if (captureInteractionLocked()) return;
            cancelPendingCaptureImages();
            if (typeof cancelPendingProjectLoad === 'function') cancelPendingProjectLoad();
            if (typeof CameraGuide === 'undefined') {
                showToast('カメラガイドを利用できません。画像を選択してください。', 'warning');
                chooser.click();
                return;
            }
            const camera = new CameraGuide(type, {
                plane: selectedPlane,
                side: facingSide,
                cervical: cervicalModeEnabled,
                reference: type === 'after' ? beforeImage?.src : null,
                onCapture: file => handleImageUpload(file, type),
                onChooseFile: () => chooser.click()
            });
            camera.show();
        });
    }

    document.getElementById('swapPostureImages')?.addEventListener('click', () => {
        if (captureInteractionLocked() || !beforeImage || !afterImage) return;
        setCaptureImages(afterImage, beforeImage);
        showStatus('BeforeとAfterを入れ替えました。再度分析してください。', 'info');
    });
}

// 分析・データ管理のイベントリスナー
function setupAnalysisListeners() {
    updateAnalyzeButton();
    
    // 分析ボタン
    const analyzeBtn = document.getElementById('analyzeBtn');
    if (analyzeBtn) {
        analyzeBtn.addEventListener('click', analyzePose);
    }
    
    // レイアウト選択
    const layoutHorizontal = document.getElementById('layoutHorizontal');
    const layoutVertical = document.getElementById('layoutVertical');
    
    if (layoutHorizontal) {
        layoutHorizontal.addEventListener('click', () => {
            console.log('🔘 横並びボタンクリック');
            currentLayout = 'horizontal';
            updateLayoutButtons();
            updateDisplay();
        });
    }
    
    if (layoutVertical) {
        layoutVertical.addEventListener('click', () => {
            console.log('🔘 縦並びボタンクリック');
            currentLayout = 'vertical';
            updateLayoutButtons();
            updateDisplay();
        });
    }
    
    // 表示設定
    const showSkeletonCheck = document.getElementById('showSkeleton');
    if (showSkeletonCheck) {
        showSkeletonCheck.addEventListener('change', (e) => {
            showSkeleton = e.target.checked;
            updateDisplay();
        });
    }
    
    const showMetricsCheck = document.getElementById('showMetrics');
    if (showMetricsCheck) {
        showMetricsCheck.addEventListener('change', (e) => {
            showMetrics = e.target.checked;
            // metricsArea.style.displayの直接設定は削除
            // generateMetrics()内で適切に制御される
            updateDisplay();
        });
    }
    
    const showReferenceLineCheck = document.getElementById('showReferenceLine');
    if (showReferenceLineCheck) {
        // 初期状態をJavaScriptの変数と同期
        showReferenceLineCheck.checked = showReferenceLine;
        
        showReferenceLineCheck.addEventListener('change', (e) => {
            showReferenceLine = e.target.checked;
            updateDisplay();
        });
    }
    
    // 線の太さ
    const lineWidthSlider = document.getElementById('lineWidth');
    const lineWidthValue = document.getElementById('lineWidthValue');
    if (lineWidthSlider && lineWidthValue) {
        lineWidthSlider.addEventListener('input', (e) => {
            lineWidth = parseInt(e.target.value);
            lineWidthValue.textContent = `${lineWidth}px`;
            updateDisplay();
        });
    }
    
    // 色選択
    document.querySelectorAll('.color-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const target = btn.dataset.target;
            const color = btn.dataset.color;
            
            // 同じグループの他のボタンからactiveを削除
            document.querySelectorAll(`.color-btn[data-target="${target}"]`).forEach(b => {
                b.classList.remove('active');
            });
            btn.classList.add('active');
            
            if (target === 'before') {
                beforeColor = color;
            } else {
                afterColor = color;
            }
            updateDisplay();
        });
    });
    
    // 表示更新ボタン
    const updateDisplayBtn = document.getElementById('updateDisplayBtn');
    if (updateDisplayBtn) {
        updateDisplayBtn.addEventListener('click', () => {
            // ボタンアニメーション
            const icon = updateDisplayBtn.querySelector('i');
            if (icon) {
                icon.classList.add('fa-spin');
                setTimeout(() => {
                    icon.classList.remove('fa-spin');
                }, 1000);
            }
            
            // 表示を更新
            updateDisplay();
        });
    }
    
    // データ保存・読み込み
    const saveDataBtn = document.getElementById('saveDataBtn');
    const loadDataBtn = document.getElementById('loadDataBtn');
    const loadDataInput = document.getElementById('loadDataInput');
    
    if (saveDataBtn) {
        saveDataBtn.addEventListener('click', saveData);
    }
    
    if (loadDataBtn) {
        loadDataBtn.addEventListener('click', () => {
            loadDataInput.click();
        });
    }
    
    if (loadDataInput) {
        loadDataInput.addEventListener('change', loadData);
    }
    
    // エクスポートドロップダウン
    // エクスポートボタン（直接実行）
    const exportPdfBtn = document.getElementById('exportPdfBtn');
    const exportPngBtn = document.getElementById('exportPngBtn');
    const exportJpgBtn = document.getElementById('exportJpgBtn');
    
    if (exportPdfBtn) {
        exportPdfBtn.addEventListener('click', () => {
            console.log('📄 PDF出力開始');
            exportDoc('pdf');
        });
    }
    
    if (exportPngBtn) {
        exportPngBtn.addEventListener('click', () => {
            console.log('🖼️ PNG出力開始');
            exportDoc('png');
        });
    }
    
    if (exportJpgBtn) {
        exportJpgBtn.addEventListener('click', () => {
            console.log('🖼️ JPG出力開始');
            exportDoc('jpg');
        });
    }
    
    // 矢状面分析設定
    document.querySelectorAll('input[name="facingSide"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
            facingSide = e.target.value;
            console.log('🔄 撮影側面変更:', facingSide, '| チェック状態:', {
                left: document.getElementById('facingSideLeft')?.checked,
                right: document.getElementById('facingSideRight')?.checked
            });
            console.log('   → 次のランドマークを使用予定:', {
                earIdx: facingSide === 'right' ? 8 : 7,
                shoulderIdx: facingSide === 'right' ? 12 : 11,
                eyeIdx: facingSide === 'right' ? 5 : 2
            });
            
            // 分析済みの場合は表示を更新
            if (beforePose && afterPose) {
                console.log('   → 分析済みデータあり、表示を更新します');
                updateDisplay();
            } else {
                console.log('   → まだ分析されていません（表示更新なし）');
            }
        });
    });
    
    // 頸部測定項目の選択（ラジオボタン）
    const cervicalMeasurementRadios = document.getElementsByName('cervicalMeasurement');
    cervicalMeasurementRadios.forEach(radio => {
        radio.addEventListener('change', (e) => {
            const selectedValue = e.target.value;
            
            if (selectedValue === 'alignment') {
                enableAlignment = true;
                enableROM = false;
                console.log('🔄 アライメント評価モード選択');
            } else if (selectedValue === 'rom') {
                enableAlignment = false;
                enableROM = true;
                console.log('🔄 後屈可動域測定モード選択');
            }
            
            updateDisplay();
        });
    });
    
    const showSagittalMarkersCheckbox = document.getElementById('showSagittalMarkers');
    if (showSagittalMarkersCheckbox) {
        showSagittalMarkersCheckbox.addEventListener('change', (e) => {
            showSagittalMarkers = e.target.checked;
            updateDisplay();
        });
    }
    
    const showSagittalLinesCheckbox = document.getElementById('showSagittalLines');
    if (showSagittalLinesCheckbox) {
        showSagittalLinesCheckbox.addEventListener('change', (e) => {
            showSagittalLines = e.target.checked;
            updateDisplay();
        });
    }
    
    const showSagittalReferenceCheckbox = document.getElementById('showSagittalReference');
    if (showSagittalReferenceCheckbox) {
        showSagittalReferenceCheckbox.addEventListener('change', (e) => {
            showSagittalReference = e.target.checked;
            updateDisplay();
        });
    }
    
    const showCervicalMetricsCheckbox = document.getElementById('showCervicalMetrics');
    if (showCervicalMetricsCheckbox) {
        showCervicalMetricsCheckbox.addEventListener('change', (e) => {
            showCervicalMetrics = e.target.checked;
            console.log('🔄 頸部モード数値データ表示:', showCervicalMetrics);
            updateDisplay();
        });
    }
    
}

function formatDate(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function showStatus(message, type = 'info') {
    const statusEl = document.getElementById('analysisStatus');
    if (!statusEl) return;
    
    statusEl.className = `analysis-status ${type}`;
    
    let icon = 'fa-info-circle';
    if (type === 'analyzing') icon = 'fa-spinner fa-spin';
    else if (type === 'success') icon = 'fa-check-circle';
    else if (type === 'error') icon = 'fa-exclamation-triangle';
    
    const symbol = document.createElement('i');
    symbol.className = `fas ${icon}`;
    symbol.setAttribute('aria-hidden', 'true');
    const body = document.createElement('span');
    body.textContent = message;
    statusEl.replaceChildren(symbol, body);
}

// トーストメッセージ表示関数
function showToast(message, type = 'info', duration = 3000) {
    // 既存のトーストを削除
    const existingToast = document.querySelector('.toast-message');
    if (existingToast) {
        existingToast.remove();
    }
    
    // トースト要素作成
    const toast = document.createElement('div');
    toast.className = `toast-message toast-${type}`;
    
    // アイコンと色の設定
    let icon = 'fa-info-circle';
    let color = '#2196F3';
    if (type === 'success') {
        icon = 'fa-check-circle';
        color = '#4CAF50';
    } else if (type === 'error') {
        icon = 'fa-exclamation-triangle';
        color = '#F44336';
        duration = 5000; // エラーは長く表示
    } else if (type === 'warning') {
        icon = 'fa-exclamation-circle';
        color = '#FF9800';
    }
    
    const symbol = document.createElement('i');
    symbol.className = `fas ${icon}`;
    symbol.setAttribute('aria-hidden', 'true');
    const body = document.createElement('span');
    body.textContent = message;
    toast.replaceChildren(symbol, body);
    
    // スタイル適用
    Object.assign(toast.style, {
        position: 'fixed',
        top: '20px',
        right: '20px',
        backgroundColor: 'white',
        color: '#333',
        padding: '16px 24px',
        borderRadius: '8px',
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        zIndex: '10000',
        minWidth: '280px',
        maxWidth: '400px',
        borderLeft: `4px solid ${color}`,
        animation: 'slideInRight 0.3s ease-out',
        fontSize: '14px'
    });
    
    document.body.appendChild(toast);
    
    // 自動削除
    setTimeout(() => {
        toast.style.animation = 'slideOutRight 0.3s ease-in';
        setTimeout(() => toast.remove(), 300);
    }, duration);
}

// トーストアニメーション用のCSSを動的追加
if (!document.querySelector('#toast-animations')) {
    const style = document.createElement('style');
    style.id = 'toast-animations';
    style.textContent = `
        @keyframes slideInRight {
            from {
                transform: translateX(100%);
                opacity: 0;
            }
            to {
                transform: translateX(0);
                opacity: 1;
            }
        }
        @keyframes slideOutRight {
            from {
                transform: translateX(0);
                opacity: 1;
            }
            to {
                transform: translateX(100%);
                opacity: 0;
            }
        }
        .toast-message i {
            font-size: 18px;
        }
        @media (max-width: 768px) {
            .toast-message {
                right: 10px !important;
                left: 10px !important;
                max-width: calc(100vw - 20px) !important;
                min-width: auto !important;
            }
        }
    `;
    document.head.appendChild(style);
}

function updateLayoutButtons() {
    const horizontalBtn = document.getElementById('layoutHorizontal');
    const verticalBtn = document.getElementById('layoutVertical');
    const previewCanvas = document.getElementById('previewCanvas');
    
    if (currentLayout === 'horizontal') {
        horizontalBtn?.classList.add('active');
        verticalBtn?.classList.remove('active');
        previewCanvas?.classList.remove('layout-vertical');
        previewCanvas?.classList.add('layout-horizontal');
    } else {
        horizontalBtn?.classList.remove('active');
        verticalBtn?.classList.add('active');
        previewCanvas?.classList.remove('layout-horizontal');
        previewCanvas?.classList.add('layout-vertical');
    }
    
    console.log('📐 プレビューキャンバスのレイアウト更新:', currentLayout);
}

let captureImageRequest = 0;

function captureInteractionLocked() {
    return typeof analysisInProgress !== 'undefined' && analysisInProgress;
}

function cancelPendingCaptureImages() {
    captureImageRequest += 1;
    if (typeof closeCropModal === 'function') closeCropModal();
    if (typeof CameraGuide !== 'undefined') CameraGuide.current?.close();
}

function handleImageUpload(file, type) {
    if (!file || captureInteractionLocked()) return;
    if (!file.type.startsWith('image/') && file.type !== '') {
        showToast('画像ファイルを選択してください。', 'warning');
        return;
    }

    cancelPendingCaptureImages();
    if (typeof cancelPendingProjectLoad === 'function') cancelPendingProjectLoad();
    const request = captureImageRequest;
    const reader = new FileReader();

    const showReadError = (message) => {
        if (request === captureImageRequest) showToast(message, 'error');
    };
    reader.onload = event => {
        if (request !== captureImageRequest || captureInteractionLocked()) return;
        const source = event.target.result;
        if (typeof openCropModal === 'function') {
            openCropModal(source, type, image => processUploadedImage(image, type, request), showReadError);
        } else {
            processUploadedImage(source, type, request);
        }
    };
    reader.onerror = () => showReadError('画像ファイルを開けませんでした。別の画像を選択してください。');
    reader.readAsDataURL(file);
}

function readCaptureImage(source) {
    return new Promise((resolve, reject) => {
        if (typeof source !== 'string' || !source) {
            reject(new Error('画像が選択されていません。'));
            return;
        }
        const image = new Image();
        const fail = () => {
            image.onload = image.onerror = null;
            reject(new Error('画像を開けませんでした。JPEGまたはPNGで保存し直してお試しください。'));
        };
        image.onload = () => {
            if (!image.naturalWidth || !image.naturalHeight) {
                fail();
                return;
            }
            image.onload = image.onerror = null;
            resolve(image);
        };
        image.onerror = fail;
        image.src = source;
    });
}

async function processUploadedImage(imageData, type, request = captureImageRequest) {
    try {
        const image = await readCaptureImage(imageData);
        if (request !== captureImageRequest || captureInteractionLocked()) return;
        if (type === 'before') setCaptureImages(image, afterImage);
        else setCaptureImages(beforeImage, image);
    } catch (error) {
        if (request === captureImageRequest) showToast(error.message, 'error');
    }
}

function setCaptureImages(nextBefore, nextAfter) {
    cancelPendingCaptureImages();
    if (typeof cancelPendingProjectLoad === 'function') cancelPendingProjectLoad();
    const beforeChanged = nextBefore !== beforeImage;
    const afterChanged = nextAfter !== afterImage;

    if (beforeChanged) {
        beforeImage = nextBefore;
        beforeOriginalImage = null;
        beforePose = null;
        beforeImageSrc = null;
        showPreviewThumbnail(beforeImage?.src, 'previewBefore');
    }
    if (afterChanged) {
        afterImage = nextAfter;
        afterOriginalImage = null;
        afterPose = null;
        afterImageSrc = null;
        showPreviewThumbnail(afterImage?.src, 'previewAfter');
    }
    if (beforeChanged || afterChanged) invalidateCaptureResults();
    updateAnalyzeButton();
}

function invalidateCaptureResults() {
    for (const id of ['reportContent', 'displaySettings', 'dataManagementSection', 'exportSection']) {
        const element = document.getElementById(id);
        if (element) element.style.display = 'none';
    }
    for (const id of ['comparisonArea', 'metricsArea']) {
        document.getElementById(id)?.replaceChildren();
    }
    const emptyState = document.getElementById('emptyState');
    if (emptyState) emptyState.style.display = 'flex';
    hidePreviewZoomControls();
}

function showPreviewThumbnail(src, elementId) {
    const preview = document.getElementById(elementId);
    if (!preview) return;
    preview.replaceChildren();
    preview.classList.toggle('active', Boolean(src));
    if (!src) return;

    const image = document.createElement('img');
    image.alt = elementId === 'previewBefore' ? 'Before画像のプレビュー' : 'After画像のプレビュー';
    image.src = src;
    preview.appendChild(image);
}

function refreshCaptureControls() {
    const locked = captureInteractionLocked();
    for (const [label, image] of [['Before', beforeImage], ['After', afterImage]]) {
        const choose = document.getElementById('uploadArea' + label);
        const camera = document.getElementById('enableCameraGuide' + label);
        const remove = document.getElementById('removeImage' + label);
        const buttonText = image ? '差し替える' : '画像を選ぶ';

        if (choose) {
            choose.disabled = locked;
            choose.setAttribute('aria-label', label + (image ? '画像を差し替える' : '画像を選ぶ'));
            const text = choose.querySelector('.upload-action-label');
            if (text) text.textContent = buttonText;
        }
        if (camera) camera.disabled = locked;
        if (remove) {
            remove.disabled = locked;
            remove.hidden = !image;
        }
    }

    const pairReady = Boolean(beforeImage && afterImage);
    const swap = document.getElementById('swapPostureImages');
    const analyze = document.getElementById('analyzeBtn');
    if (swap) swap.disabled = locked || !pairReady;
    if (analyze) analyze.disabled = locked || !pairReady;
    return pairReady;
}

function updateAnalyzeButton() {
    const pairReady = refreshCaptureControls();
    if (captureInteractionLocked()) return;
    if (pairReady) {
        showStatus('分析を開始する準備ができました。', 'success');
    } else {
        const missing = beforeImage ? 'After画像' : afterImage ? 'Before画像' : 'BeforeとAfterの画像';
        showStatus(missing + 'を選ぶか、撮影してください。', 'info');
    }
}

function setAnalysisBusy(busy) {
    analysisInProgress = busy;
    const button = document.getElementById('analyzeBtn');
    button.setAttribute('aria-busy', String(busy));
    document.getElementById('loadDataBtn').disabled = busy;
    document.getElementById('newAnalysisBtn').disabled = busy || startingSample;
    document.getElementById('sampleAnalysisBtn').disabled = busy || startingSample;
    refreshCaptureControls();
}

async function analyzePose() {
    if (analysisInProgress || !beforeImage || !afterImage) return;
    cancelPendingProjectLoad();
    const images = { before: beforeImage, after: afterImage };
    setAnalysisBusy(true);
    try {
        if (!pose) pose = createPoseEngine();
        const cachedBefore = beforeImageSrc === images.before.src ? beforePose : null;
        const cachedAfter = afterImageSrc === images.after.src ? afterPose : null;
        const nextBefore = cachedBefore || await analyzeCapture(images.before, 'Before', 1);
        const nextAfter = cachedAfter || await analyzeCapture(images.after, 'After', 2);

        if (images.before !== beforeImage || images.after !== afterImage) return;
        beforePose = nextBefore;
        afterPose = nextAfter;
        beforeImageSrc = images.before.src;
        afterImageSrc = images.after.src;
        beforeOriginalImage = images.before;
        afterOriginalImage = images.after;
        displayResults();
        updateCaptureQuality();
        for (const id of ['displaySettings', 'dataManagementSection', 'exportSection']) {
            document.getElementById(id).style.display = 'block';
        }
        showStatus('分析が完了しました', 'success');
    } catch (error) {
        const engine = pose;
        pose = null;
        if (engine) Promise.resolve().then(() => engine.close()).catch(() => {});
        if (images.before !== beforeImage || images.after !== afterImage) return;
        showStatus(error.message || '分析中にエラーが発生しました。もう一度お試しください。', 'error');
    } finally {
        setAnalysisBusy(false);
    }
}

async function analyzeCapture(image, label, index) {
    showStatus(label + 'の写真を分析中 (' + index + '/2)', 'analyzing');
    let result;
    try {
        result = await detectPose(image, pose);
    } catch (_) {
        throw new Error(label + 'の分析を開始できないか、途中で止まりました。接続と画像を確認し、もう一度お試しください。');
    }
    if (!result) {
        throw new Error(label + 'の写真から人物を検出できません。明るい場所で、必要な部位が写った写真をお使いください。');
    }
    return result;
}

async function detectPose(image, engine) {
    const naturalWidth = image.naturalWidth || image.width;
    const naturalHeight = image.naturalHeight || image.height;
    const ratio = Math.min(1, 1280 / Math.max(naturalWidth, naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('画像を処理できません。');
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

    let timeout;
    const deadline = new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error('分析がタイムアウトしました。')), 25000);
    });
    const inference = async () => {
        await engine.initialize();
        // 静止画ごとに前のフレームの追跡状態を消す。
        engine.reset();
        const output = new Promise(resolve => { engine.onResults(resolve); });
        const [result] = await Promise.all([output, engine.send({ image: canvas })]);
        if (!result.poseLandmarks?.length) return null;
        const automaticLandmarks = result.poseLandmarks.map(point => ({ ...point }));
        return { poseLandmarks: automaticLandmarks.map(point => ({ ...point })), automaticLandmarks };
    };
    try {
        return await Promise.race([inference(), deadline]);
    } finally {
        clearTimeout(timeout);
    }
}

function captureQualityMessages(before, after, plane, side, cervical) {
    const messages = [];
    const left = side === 'left';
    const groups = [
        { name: '顔', indexes: plane === 'frontal' ? [0] : (left ? [2, 7] : [5, 8]) },
        { name: '肩', indexes: plane === 'frontal' ? [11, 12] : [left ? 11 : 12] }
    ];
    if (plane === 'frontal' || !cervical) {
        groups.push({ name: '腰', indexes: plane === 'frontal' ? [23, 24] : [left ? 23 : 24] });
    }
    if (plane === 'sagittal' && !cervical) {
        groups.push({ name: '膝・足首', indexes: left ? [25, 27] : [26, 28] });
    }
    const label = (name, points) => {
        const uncertain = groups.filter(group => group.indexes.some(index => !isUsableLandmark(points[index])));
        if (uncertain.length) messages.push(name + 'で' + uncertain.map(group => group.name).join('・') + 'を確認してください。撮り直すか、ランドマークを修正できます。');
    };
    label('Before', before);
    label('After', after);

    const span = points => {
        const top = points[0];
        const ankle = [points[27], points[28]].filter(isUsableLandmark).sort((a, b) => b.y - a.y)[0];
        return isUsableLandmark(top) && ankle ? ankle.y - top.y : 0;
    };
    const spans = [span(before), span(after)];
    if (!cervical && spans.every(value => value > 0.15) && Math.min(...spans) / Math.max(...spans) < 0.8) {
        messages.push('写真内で人物の大きさが異なります。距離とトリミングをそろえてください。');
    }
    if (plane === 'sagittal') {
        const direction = points => {
            const nose = points[0];
            const ear = points[left ? 7 : 8];
            if (!isUsableLandmark(nose) || !isUsableLandmark(ear)) return 0;
            const dx = nose.x - ear.x;
            return Math.abs(dx) >= 0.025 ? Math.sign(dx) : 0;
        };
        if (direction(before) * direction(after) === -1) messages.push('BeforeとAfterで顔の向きが異なって見えます。同じ側面の写真を選んでください。');
    }
    return messages;
}

function updateCaptureQuality() {
    const panel = document.getElementById('captureQuality');
    const list = document.getElementById('captureQualityMessages');
    if (!panel || !list) return;
    const warnings = beforePose?.poseLandmarks && afterPose?.poseLandmarks
        ? captureQualityMessages(beforePose.poseLandmarks, afterPose.poseLandmarks, selectedPlane, facingSide, cervicalModeEnabled)
        : [];
    list.replaceChildren(...warnings.map(warning => {
        const item = document.createElement('li');
        item.textContent = warning;
        return item;
    }));
    panel.hidden = !warnings.length;
}

function displayResults() {
    console.log('📊 結果表示開始');
    
    // 空の状態を非表示、レポートコンテンツを表示
    const emptyState = document.getElementById('emptyState');
    const reportContent = document.getElementById('reportContent');
    
    if (emptyState) {
        emptyState.style.display = 'none';
    }
    if (reportContent) {
        reportContent.style.display = 'flex';
    }
    
    // preview-canvasにレイアウトクラスを追加
    const previewCanvas = document.getElementById('previewCanvas');
    if (previewCanvas) {
        previewCanvas.className = `preview-canvas layout-${currentLayout}`;
    }
    
    // 比較エリアを生成
    generateComparisonArea();
    
    generateMetrics();
    syncReportMetadata();
    if (typeof updateCaptureQuality === 'function') updateCaptureQuality();
    
    // ランドマーク編集ボタンを表示
    const editLandmarksBtn = document.getElementById('editLandmarksBtn');
    if (editLandmarksBtn) {
        editLandmarksBtn.style.display = 'block';
    }
    
    // A4プレビューZOOMコントロールを表示
    showPreviewZoomControls();
}

function generateComparisonArea() {
    const comparisonArea = document.getElementById('comparisonArea');
    if (!comparisonArea) return;
    
    console.log('🎨 generateComparisonArea 実行開始');
    console.log('   - currentLayout:', currentLayout);
    console.log('   - beforeImage:', beforeImage ? `${beforeImage.width}x${beforeImage.height}` : 'null');
    console.log('   - afterImage:', afterImage ? `${afterImage.width}x${afterImage.height}` : 'null');
    console.log('   - beforePose:', beforePose ? 'あり' : 'なし');
    console.log('   - afterPose:', afterPose ? 'あり' : 'なし');
    
    // Before/After の Canvas を作成
    comparisonArea.innerHTML = `
        <div class="comparison-item">
            <div class="comparison-label" style="background: ${beforeColor};">Before</div>
            <div class="comparison-canvas-wrapper">
                <canvas class="comparison-canvas" id="canvasBefore"></canvas>
            </div>
        </div>
        <div class="comparison-item">
            <div class="comparison-label" style="background: ${afterColor};">After</div>
            <div class="comparison-canvas-wrapper">
                <canvas class="comparison-canvas" id="canvasAfter"></canvas>
            </div>
        </div>
    `;
    
    console.log('   innerHTML設定完了');
    
    // innerHTML設定後にクラスとスタイルを設定（重要：この順序）
    comparisonArea.className = `comparison-area layout-${currentLayout}`;
    console.log('   className設定完了:', comparisonArea.className);
    
    // 【最重要】インラインスタイルで絶対的に横並びを強制
    const styleValue = 'display: flex !important; flex-direction: row !important; flex-wrap: nowrap !important; gap: 10px; justify-content: center; align-items: flex-start;';
    comparisonArea.setAttribute('style', styleValue);
    console.log('   style設定完了:', comparisonArea.getAttribute('style'));
    
    // 設定後の確認
    const computedStyle = window.getComputedStyle(comparisonArea);
    console.log('   ✅ 計算済みスタイル確認:');
    console.log('      display:', computedStyle.display);
    console.log('      flex-direction:', computedStyle.flexDirection);
    console.log('      flex-wrap:', computedStyle.flexWrap);
    
    // Canvasに描画
    drawComparisonCanvas('canvasBefore', beforeImage, beforePose, beforeColor);
    drawComparisonCanvas('canvasAfter', afterImage, afterPose, afterColor);
    
    // 描画後のcanvas確認
    const canvasBefore = document.getElementById('canvasBefore');
    const canvasAfter = document.getElementById('canvasAfter');
    console.log('📊 Canvas描画後の確認:');
    console.log('   - canvasBefore:', canvasBefore ? `${canvasBefore.width}x${canvasBefore.height}` : 'null');
    console.log('   - canvasAfter:', canvasAfter ? `${canvasAfter.width}x${canvasAfter.height}` : 'null');
    
    console.log('🎨 generateComparisonArea 実行完了');
}

function drawComparisonCanvas(canvasId, image, poseResults, color) {
    console.log('🎨 drawComparisonCanvas 開始:', canvasId);
    console.log('   - currentLayout:', currentLayout);
    console.log('   - image:', image ? `${image.width}x${image.height}` : 'null');
    
    const canvas = document.getElementById(canvasId);
    if (!canvas) {
        console.error('❌ Canvas要素が見つかりません:', canvasId);
        return;
    }
    console.log('✅ Canvas要素取得成功:', canvasId);
    
    // 元画像を使用（高解像度表示・エクスポート用）
    const originalImage = (canvasId === 'canvasBefore') ? beforeOriginalImage : afterOriginalImage;
    const displayImage = originalImage || image;  // フォールバック: 元画像がない場合は解析用画像
    
    if (originalImage) {
        console.log('💎 元画像を使用（高解像度）:', displayImage.width, 'x', displayImage.height);
    } else {
        console.log('⚠️ 元画像なし、解析画像を使用:', displayImage.width, 'x', displayImage.height);
    }
    
    // レイアウトに応じてCanvasの最大サイズを設定
    // 画像比率: 3:4 (横:縦) = 0.75
    // A4サイズ: 横向き297x210mm、縦向き210x297mm
    // padding 20mm x 2 = 40mm を引く
    // 1mm ≈ 3.7795px (96dpi)
    let maxWidth, maxHeight;
    
    if (currentLayout === 'vertical') {
        // A4縦向き (210mm x 297mm) - Before/Afterを横並び配置
        // 実効エリア: (210-40) x (297-40) = 170mm x 257mm
        // 画像エリア: 257 - 15(ヘッダー) - 20(メトリクス) - 15(gap) = 207mm
        // 各画像: 155mm x 207mm (3:4比率、100%使用で完全最大化)
        const baseFactor = 1.0;  // プレビュー時は1.0、エクスポート時はhtml2canvasのscale=2で高解像度化
        maxWidth = 155 * 3.7795 * baseFactor;   // 約586px
        maxHeight = 207 * 3.7795 * baseFactor;  // 約782px
        console.log('📐 縦レイアウト - Canvas最大サイズ:', maxWidth, 'x', maxHeight);
    } else {
        // A4横向き (297mm x 210mm) - Before/Afterを横並び配置
        // 実効エリア: (297-40) x (210-40) = 257mm x 170mm
        // ヘッダー(15mm) + 画像(120mm) + 数値(15mm) + 余裕(20mm) = 170mm
        // 各画像: 90mm x 120mm (3:4比率)
        const baseFactor = 1.0;  // プレビュー時は1.0、エクスポート時はhtml2canvasのscale=2で高解像度化
        maxWidth = 90 * 3.7795 * baseFactor;    // 約340px
        maxHeight = 120 * 3.7795 * baseFactor;  // 約453px
        console.log('📐 横レイアウト - Canvas最大サイズ:', maxWidth, 'x', maxHeight);
    }
    
    let width = displayImage.width;
    let height = displayImage.height;
    
    console.log('🖼️ 使用画像サイズ:', width, 'x', height);
    console.log('📏 maxWidth:', maxWidth, ', maxHeight:', maxHeight);
    
    // アスペクト比を維持してリサイズ
    const displayRatio = Math.min(maxWidth / width, maxHeight / height);
    if (width > maxWidth || height > maxHeight) {
        width = width * displayRatio;
        height = height * displayRatio;
        console.log('🔄 表示用リサイズ:', width, 'x', height, '(ratio:', displayRatio.toFixed(3), ')');
    } else {
        console.log('ℹ️ リサイズ不要（画像が最大サイズ内）');
    }
    
    canvas.width = width;
    canvas.height = height;
    
    // Canvas要素のCSS表示サイズを内部解像度と一致させる
    // これにより、1:1のピクセルマッピングが保証され、画像が歪まない
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    
    console.log('✅ Canvas設定完了:', canvasId, '-', canvas.width, 'x', canvas.height);
    console.log('   - Canvas style.width:', canvas.style.width);
    console.log('   - Canvas style.height:', canvas.style.height);
    
    const ctx = canvas.getContext('2d');
    
    // 元画像を描画
    ctx.drawImage(displayImage, 0, 0, width, height);
    
    // 骨格線とマーカーの描画（座標をスケーリング）
    if (selectedPlane === 'sagittal' && cervicalModeEnabled) {
        // 頸部モード: 頸部マーカーのみ描画（全身骨格線は描画しない）
        if (poseResults && poseResults.poseLandmarks && (enableAlignment || enableROM)) {
            drawSagittalAnalysisScaled(ctx, poseResults.poseLandmarks, width, height);
        }
    } else {
        // 全身モード: 全身骨格線のみ描画（矢状面マーカーは表示しない）
        if (showSkeleton && poseResults && poseResults.poseLandmarks) {
            drawSkeletonScaled(ctx, poseResults.poseLandmarks, width, height, color);
        }
    }

    if (poseResults?.poseLandmarks) {
        drawMeasurementWarnings(ctx, poseResults.poseLandmarks, width, height);
    }
}

function drawSkeletonScaled(ctx, landmarks, canvasWidth, canvasHeight, color) {
    // 📐 矢状面の基準線を最初に描画（最背面）
    if (selectedPlane === 'sagittal' && showReferenceLine) {
        drawReferenceLineScaled(ctx, landmarks, canvasWidth, canvasHeight);
    }
    
    // MediaPipe Pose の関節接続定義
    let connections;
    
    if (selectedPlane === 'frontal') {
        // 前額面（正面）
        connections = [
            [0, 7], [0, 8],
            [11, 12], [11, 13], [13, 15], [15, 17], [15, 19], [15, 21], [17, 19],
            [12, 14], [14, 16], [16, 18], [16, 20], [16, 22], [18, 20],
            [11, 23], [12, 24], [23, 24],
            [23, 25], [25, 27], [27, 29], [29, 31], [27, 31],
            [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]
        ];
    } else {
        // 矢状面（側面）
        const isRightSide = facingSide === 'right';
        
        if (isRightSide) {
            connections = [
                [8, 12], [12, 24],
                [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]
            ];
        } else {
            connections = [
                [7, 11], [11, 23],
                [23, 25], [25, 27], [27, 29], [29, 31], [27, 31]
            ];
        }
    }
    
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    
    // 線を描画（座標をスケーリング）
    connections.forEach(([start, end]) => {
        const startPoint = landmarks[start];
        const endPoint = landmarks[end];
        
        if (isUsableLandmark(startPoint) && isUsableLandmark(endPoint)) {
            ctx.beginPath();
            // 座標変換: MediaPipe正規化座標(0-1) → 表示座標(canvas上のピクセル)
            // canvasWidthとcanvasHeightは既に表示サイズなので、そのまま掛けるだけでOK
            ctx.moveTo(startPoint.x * canvasWidth, startPoint.y * canvasHeight);
            ctx.lineTo(endPoint.x * canvasWidth, endPoint.y * canvasHeight);
            ctx.stroke();
        }
    });
    
    // 関節点を描画
    ctx.fillStyle = color;
    const pointsToShow = new Set();
    connections.forEach(([start, end]) => {
        pointsToShow.add(start);
        pointsToShow.add(end);
    });
    
    const facePointsToExclude = new Set([1, 2, 3, 4, 5, 6, 9, 10]);
    
    landmarks.forEach((landmark, index) => {
        if (pointsToShow.has(index) && !facePointsToExclude.has(index) && isUsableLandmark(landmark)) {
            // 座標変換: MediaPipe正規化座標(0-1) → 表示座標
            const x = landmark.x * canvasWidth;
            const y = landmark.y * canvasHeight;
            
            ctx.beginPath();
            ctx.arc(x, y, lineWidth * 1.5, 0, 2 * Math.PI);
            ctx.fill();
        }
    });
}

function drawReferenceLineScaled(ctx, landmarks, canvasWidth, canvasHeight) {
    const ear = landmarks[getSagittalLandmarkIndices().ear];
    if (!isUsableLandmark(ear)) return;

    // 座標変換: MediaPipe正規化座標(0-1) → 表示座標
    const x = ear.x * canvasWidth;
    
    ctx.save();
    ctx.strokeStyle = COLORS.REFERENCE;
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 5]);
    
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvasHeight);
    ctx.stroke();
    
    ctx.restore();
}

function drawSagittalAnalysisScaled(ctx, landmarks, canvasWidth, canvasHeight) {
    const indices = getSagittalLandmarkIndices();
    const ear = landmarks[indices.ear];
    const shoulder = landmarks[indices.shoulder];
    const eye = landmarks[indices.eye];
    if (!isUsableLandmark(ear)) return;

    // 座標変換: MediaPipe正規化座標(0-1) → 表示座標
    // canvasWidthとcanvasHeightは既に表示サイズなので、そのまま掛けるだけでOK
    const earX = ear.x * canvasWidth;
    const earY = ear.y * canvasHeight;
    
    // 全身モードまたはアライメント評価モード
    if (enableAlignment && isUsableLandmark(shoulder)) {
        const shoulderX = shoulder.x * canvasWidth;
        const shoulderY = shoulder.y * canvasHeight;
        
        // マーカー描画
        if (showSagittalMarkers) {
            // 耳マーカー
            ctx.beginPath();
            ctx.arc(earX, earY, 5, 0, 2 * Math.PI);
            ctx.fillStyle = '#FFD700'; // 金色
            ctx.fill();
            ctx.strokeStyle = '#FFA500';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            
            // 肩マーカー
            ctx.beginPath();
            ctx.arc(shoulderX, shoulderY, 5, 0, 2 * Math.PI);
            ctx.fillStyle = '#4CAF50'; // 緑
            ctx.fill();
            ctx.strokeStyle = '#2E7D32';
            ctx.lineWidth = 1.5;
            ctx.stroke();
        }
        
        // 測定線（耳-肩）
        if (showSagittalLines) {
            ctx.beginPath();
            ctx.moveTo(earX, earY);
            ctx.lineTo(shoulderX, shoulderY);
            ctx.strokeStyle = '#FF9800'; // オレンジ
            ctx.lineWidth = 3;
            ctx.stroke();
        }
        
        // 垂直基準線
        if (showSagittalReference) {
            ctx.beginPath();
            ctx.moveTo(earX, earY);
            ctx.lineTo(earX, canvasHeight);
            ctx.strokeStyle = '#4CAF50'; // 緑
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 5]);
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }
    
    // 肩–耳–目の内角を構成する線。基準は水平線ではなく耳から肩への線。
    if (enableROM && isUsableLandmark(eye) && isUsableLandmark(shoulder)) {
        const eyeX = eye.x * canvasWidth;
        const eyeY = eye.y * canvasHeight;
        const shoulderX = shoulder.x * canvasWidth;
        const shoulderY = shoulder.y * canvasHeight;

        if (showSagittalMarkers) {
            for (const [x, y, fill] of [[earX, earY, '#FFD700'], [eyeX, eyeY, '#2196F3'], [shoulderX, shoulderY, '#4CAF50']]) {
                ctx.beginPath();
                ctx.arc(x, y, 5, 0, 2 * Math.PI);
                ctx.fillStyle = fill;
                ctx.fill();
                ctx.strokeStyle = '#333';
                ctx.lineWidth = 1.5;
                ctx.stroke();
            }
        }

        if (showSagittalLines) {
            ctx.beginPath();
            ctx.moveTo(shoulderX, shoulderY);
            ctx.lineTo(earX, earY);
            ctx.lineTo(eyeX, eyeY);
            ctx.strokeStyle = '#FF9800';
            ctx.lineWidth = 3;
            ctx.stroke();
        }

        if (showSagittalReference) {
            ctx.beginPath();
            ctx.moveTo(earX, earY);
            ctx.lineTo(earX, canvasHeight);
            ctx.strokeStyle = '#4CAF50';
            ctx.lineWidth = 2;
            ctx.setLineDash([5, 5]);
            ctx.stroke();
            ctx.setLineDash([]);
        }
    }
}

// 測定には、画像内に検出された点か、利用者が補正した点を使う。
function isLandmarkInFrame(point) {
    return Boolean(point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
        point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1);
}

function isUsableLandmark(point) {
    return isLandmarkInFrame(point) &&
        (point.manuallyAdjusted === true ||
            (Number.isFinite(point.visibility) && point.visibility >= DRAW_CONFIG.VISIBILITY_THRESHOLD));
}

function getSagittalLandmarkIndices() {
    return facingSide === 'right'
        ? { ear: 8, eye: 5, shoulder: 12, hip: 24, knee: 26, ankle: 28 }
        : { ear: 7, eye: 2, shoulder: 11, hip: 23, knee: 25, ankle: 27 };
}

function getMeasurementLandmarkIndices() {
    if (selectedPlane === 'frontal') return [0, 11, 12, 23, 24];
    const { ear, eye, shoulder, hip, knee, ankle } = getSagittalLandmarkIndices();
    if (!cervicalModeEnabled) return [ear, shoulder, hip, knee, ankle];
    if (enableROM) return [ear, eye, shoulder];
    if (enableAlignment) return [ear, shoulder];
    return [];
}

function getMeasurementModeLabel() {
    if (selectedPlane === 'frontal') return '前額面（正面）';
    const side = facingSide === 'right' ? '右側面' : '左側面';
    if (!cervicalModeEnabled) return `矢状面（${side}・全身姿勢）`;
    const methods = [];
    if (enableAlignment) methods.push('耳と肩の位置');
    if (enableROM) methods.push('肩–耳–目の角度');
    return `矢状面（${side}・頸部${methods.length ? '・' + methods.join('／') : ''}）`;
}

function areMeasurementsVisible() {
    return selectedPlane === 'sagittal' && cervicalModeEnabled ? showCervicalMetrics : showMetrics;
}

function drawMeasurementWarnings(ctx, landmarks, width, height) {
    if (!areMeasurementsVisible()) return;
    const uncertainPoints = getMeasurementLandmarkIndices()
        .map(index => landmarks[index])
        .filter(point => isLandmarkInFrame(point) && !isUsableLandmark(point));
    if (!uncertainPoints.length) return;

    ctx.save();
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#a34f00';
    ctx.lineWidth = 2;
    const radius = Math.min(7, width / 10, height / 10);
    for (const point of uncertainPoints) {
        const x = Math.max(radius, Math.min(width - radius, point.x * width));
        const y = Math.max(radius, Math.min(height - radius, point.y * height));
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, 2 * Math.PI);
        ctx.fillStyle = '#fff2d8';
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#783600';
        ctx.fillText('?', x, y);
    }
    ctx.restore();
}

function getMeasurementDefinitions() {
    const verticalAngle = points => angleFromVertical(points[0], points[1]);
    const horizontalGap = points => Math.abs(points[0].x - points[1].x) * 100;
    const verticalGap = points => Math.abs(points[0].y - points[1].y) * 100;
    const midpoint = (left, right) => ({
        x: (left.x + right.x) / 2,
        y: (left.y + right.y) / 2,
        px: (left.px + right.px) / 2,
        py: (left.py + right.py) / 2
    });

    if (selectedPlane === 'frontal') {
        return [
            { label: '肩の高さ差', unit: '%', axis: '画像高', indices: [11, 12], measure: verticalGap },
            { label: '骨盤の高さ差', unit: '%', axis: '画像高', indices: [23, 24], measure: verticalGap },
            { label: '体幹の左右傾き', unit: '°', indices: [11, 12, 23, 24],
                measure: ([ls, rs, lh, rh]) => angleFromVertical(midpoint(ls, rs), midpoint(lh, rh)) },
            { label: '頭部の左右偏位', unit: '%', axis: '画像幅', indices: [0, 11, 12],
                measure: ([nose, left, right]) => horizontalGap([nose, midpoint(left, right)]) }
        ];
    }

    const { ear, eye, shoulder, hip, knee, ankle } = getSagittalLandmarkIndices();
    if (cervicalModeEnabled) {
        const definitions = [];
        if (enableAlignment) {
            definitions.push(
                { label: '耳と肩を結ぶ線の傾き', unit: '°', indices: [ear, shoulder], measure: verticalAngle },
                { label: '耳と肩の水平方向の差', unit: '%', axis: '画像幅', indices: [ear, shoulder], measure: horizontalGap }
            );
        }
        if (enableROM) {
            definitions.push({
                label: '肩–耳–目の角度', unit: '°', indices: [shoulder, ear, eye],
                measure: ([a, vertex, b]) => jointAngle(a, vertex, b)
            });
        }
        return definitions;
    }

    return [
        { label: '全身の横方向のばらつき', unit: '%', axis: '画像幅', indices: [ear, shoulder, hip, ankle],
            measure: points => {
                const mean = points.reduce((sum, point) => sum + point.x, 0) / points.length;
                return Math.sqrt(points.reduce((sum, point) => sum + (point.x - mean) ** 2, 0) / points.length) * 100;
            } },
        { label: '股関節–膝の傾き', unit: '°', indices: [hip, knee], measure: verticalAngle },
        { label: '膝の内角', unit: '°', indices: [hip, knee, ankle],
            measure: ([a, vertex, b]) => jointAngle(a, vertex, b) },
        { label: '耳と肩の水平方向の差', unit: '%', axis: '画像幅', indices: [ear, shoulder], measure: horizontalGap },
        { label: '体幹の前後傾き', unit: '°', indices: [shoulder, hip], measure: verticalAngle }
    ];
}

function angleFromVertical(a, b) {
    const dx = b.px - a.px;
    const dy = b.py - a.py;
    if (Math.hypot(dx, dy) < 1) return null;
    return Math.atan2(Math.abs(dx), Math.abs(dy)) * 180 / Math.PI;
}

function jointAngle(a, vertex, b) {
    const firstX = a.px - vertex.px;
    const firstY = a.py - vertex.py;
    const secondX = b.px - vertex.px;
    const secondY = b.py - vertex.py;
    if (Math.hypot(firstX, firstY) < 1 || Math.hypot(secondX, secondY) < 1) return null;

    const cross = firstX * secondY - firstY * secondX;
    const dot = firstX * secondX + firstY * secondY;
    return Math.atan2(Math.abs(cross), dot) * 180 / Math.PI;
}

function measurePhoto(definition, landmarks, image) {
    const width = image?.naturalWidth || image?.width;
    const height = image?.naturalHeight || image?.height;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;

    const points = definition.indices.map(index => landmarks?.[index]);
    if (!points.every(isUsableLandmark)) return null;

    // MediaPipe normalizes x by image width and y by height. Restore pixel geometry for angles.
    return definition.measure(points.map(({ x, y }) => ({ x, y, px: x * width, py: y * height })));
}

function calculateMetrics(beforeLandmarks, afterLandmarks, firstImage = beforeImage, secondImage = afterImage) {
    return getMeasurementDefinitions().map(definition => ({
        label: definition.label,
        unit: definition.unit,
        axis: definition.axis,
        before: measurePhoto(definition, beforeLandmarks, firstImage),
        after: measurePhoto(definition, afterLandmarks, secondImage)
    }));
}

function generateMetricHTML(metric) {
    const before = Number.isFinite(metric.before) ? Number(metric.before.toFixed(1)) : null;
    const after = Number.isFinite(metric.after) ? Number(metric.after.toFixed(1)) : null;
    const delta = before === null || after === null ? null : after - before;
    const missing = '<span aria-label="測定不可">—</span>';
    const format = value => value === null ? missing : `${value.toFixed(1)}${metric.unit}`;
    let deltaLabel = '判定保留';
    if (delta !== null) {
        const difference = delta === 0 ? '0.0' : `${delta > 0 ? '+' : '−'}${Math.abs(delta).toFixed(1)}`;
        const deltaUnit = metric.unit === '%' ? 'pt' : metric.unit;
        deltaLabel = delta === 0
            ? `${difference}${deltaUnit}<span class="metric-status">表示上は同じ</span>`
            : `${difference}${deltaUnit}`;
    }
    const axisLabel = metric.axis ? `<span class="metric-axis">対${metric.axis}</span>` : '';
    return `<tr><th scope="row">${metric.label}${axisLabel}</th><td>${format(before)}</td><td>${format(after)}</td><td>${deltaLabel}</td></tr>`;
}

function generateMetrics() {
    const metricsArea = document.getElementById('metricsArea');
    if (!metricsArea) return;

    metricsArea.style.display = areMeasurementsVisible() && beforePose && afterPose ? 'block' : 'none';
    metricsArea.replaceChildren();
    if (metricsArea.style.display === 'none') return;

    const metrics = calculateMetrics(beforePose.poseLandmarks, afterPose.poseLandmarks);
    const hasUnavailable = metrics.some(metric => metric.before === null || metric.after === null);
    const hasRelative = metrics.some(metric => metric.unit === '%');
    const includesHeadAngle = selectedPlane === 'sagittal' && cervicalModeEnabled && enableROM;
    const notes = [
        hasRelative && '%は画像の幅または高さに対する割合、ptはパーセントポイントです。',
        includesHeadAngle && '肩–耳–目の角度は静止画の内角です。'
    ].filter(Boolean);

    metricsArea.innerHTML = `
        <div class="metrics-title" id="metricsTitle">測定値の比較</div>
        ${metrics.length ? `<table class="metrics-table" aria-labelledby="metricsTitle">
            <thead><tr><th scope="col">指標</th><th scope="col">Before</th><th scope="col">After</th><th scope="col">差分</th></tr></thead>
            <tbody>${metrics.map(generateMetricHTML).join('')}</tbody>
        </table>` : '<p class="metrics-footnote">測定方法を選択してください。</p>'}
        ${notes.length ? `<p class="metrics-footnote">${notes.join(' ')}</p>` : ''}
        ${hasUnavailable ? `<p class="metrics-footnote">判定保留：点の位置を確認してください。「?」は検出が不確かな点です。画像外の点は表示されません。</p>
            <button type="button" class="metric-edit-btn" data-html2canvas-ignore>ランドマークの位置を確認・調整</button>` : ''}
    `;
    metricsArea.querySelector('.metric-edit-btn')?.addEventListener('click', () => openLandmarkEditor());
}

function updateDisplay() {
    if (!beforePose || !afterPose) {
        console.log('⚠️ updateDisplay: beforePose または afterPose が未設定のため表示更新をスキップ');
        return;
    }
    
    console.log('🔄 表示更新 - currentLayout:', currentLayout);
    
    // preview-canvasのレイアウトクラスだけを更新（innerHTML はクリアしない）
    const previewCanvas = document.getElementById('previewCanvas');
    if (previewCanvas) {
        previewCanvas.className = `preview-canvas layout-${currentLayout}`;
        console.log('   - previewCanvas className更新:', previewCanvas.className);
    } else {
        console.error('❌ previewCanvas要素が見つかりません');
        return;
    }
    
    // 比較エリアを再生成（これでスタイルも再設定される）
    generateComparisonArea();
    
    // 各モードの表示設定に従い、非表示への切り替えも反映する。
    generateMetrics();
    syncReportMetadata();
    if (typeof updateCaptureQuality === 'function') updateCaptureQuality();
    
    console.log('✅ 表示更新完了');
    showToast('プレビューを更新しました', 'success');
}

function saveData() {
    console.log('💾 データ保存開始');
    
    if (!beforeImage || !afterImage) {
        showToast('保存するデータがありません', 'warning');
        return;
    }
    
    // データを収集
    const data = {
        version: '1.0',
        savedAt: new Date().toISOString(),
        plane: selectedPlane,
        reportTitle: document.getElementById('reportTitle').value,
        patientName: document.getElementById('patientName').value,
        reportDate: document.getElementById('reportDate').value,
        layout: currentLayout,
        showSkeleton,
        showMetrics,
        lineWidth,
        beforeColor,
        afterColor,
        beforeImage: beforeImage.src,
        afterImage: afterImage.src,
        beforePose,
        afterPose
    };
    
    // JSONファイルとしてダウンロード
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    
    const patientName = data.patientName || '無題';
    const date = data.reportDate.replace(/-/g, '');
    a.download = `姿勢分析_${patientName}_${date}.json`;
    
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
}

function loadData(e) {
    const file = e.target.files[0];
    if (!file) return;
    
    console.log('📂 データ読み込み開始');
    
    const reader = new FileReader();
    reader.onload = (event) => {
        try {
            const data = JSON.parse(event.target.result);
            console.log('📦 読み込んだデータ:', data);
            
            // データを復元
            selectedPlane = data.plane;
            document.querySelector(`input[name="plane"][value="${selectedPlane}"]`).checked = true;
            
            document.getElementById('reportTitle').value = data.reportTitle;
            document.getElementById('patientName').value = data.patientName;
            document.getElementById('reportDate').value = data.reportDate;
            
            currentLayout = data.layout;
            showSkeleton = data.showSkeleton;
            showMetrics = data.showMetrics;
            lineWidth = data.lineWidth;
            beforeColor = data.beforeColor;
            afterColor = data.afterColor;
            
            // UIを更新
            updateLayoutButtons();
            document.getElementById('showSkeleton').checked = showSkeleton;
            document.getElementById('showMetrics').checked = showMetrics;
            document.getElementById('lineWidth').value = lineWidth;
            document.getElementById('lineWidthValue').textContent = `${lineWidth}px`;
            
            // 色ボタンを更新
            document.querySelectorAll('.color-btn').forEach(btn => {
                btn.classList.remove('active');
                if (btn.dataset.target === 'before' && btn.dataset.color === beforeColor) {
                    btn.classList.add('active');
                }
                if (btn.dataset.target === 'after' && btn.dataset.color === afterColor) {
                    btn.classList.add('active');
                }
            });
            
            // 画像を復元
            const beforeImg = new Image();
            beforeImg.onload = () => {
                beforeImage = beforeImg;
                showPreviewThumbnail(data.beforeImage, 'previewBefore');
                
                const afterImg = new Image();
                afterImg.onload = () => {
                    afterImage = afterImg;
                    showPreviewThumbnail(data.afterImage, 'previewAfter');
                    
                    // 姿勢データを復元
                    beforePose = data.beforePose;
                    afterPose = data.afterPose;
                    
                    // 結果を表示
                    updateAnalyzeButton();
                    displayResults();
                    
                    const displaySettings = document.getElementById('displaySettings');
                    const dataManagementSection = document.getElementById('dataManagementSection');
                    const exportSection = document.getElementById('exportSection');
                    if (displaySettings) displaySettings.style.display = 'block';
                    if (dataManagementSection) dataManagementSection.style.display = 'block';
                    if (exportSection) exportSection.style.display = 'block';
                    
                    showStatus('データの読み込みが完了しました', 'success');
                };
                afterImg.src = data.afterImage;
            };
            beforeImg.src = data.beforeImage;
            
        } catch (error) {
            console.error('❌ データ読み込みエラー:', error);
            showToast('データの読み込みに失敗しました', 'error');
        }
    };
    
    reader.readAsText(file);
}

async function exportDoc(format) {
    if (!beforePose || !afterPose) {
        showToast('エクスポートする内容がありません', 'warning');
        return;
    }
    
    debug(`📄 エクスポート開始: ${format}`);
    showStatus(`${format.toUpperCase()}を生成中...`, 'analyzing');
    
    const previewCanvas = document.getElementById('previewCanvas');
    if (!previewCanvas) {
        showToast('プレビューが見つかりません', 'error');
        return;
    }
    
    // レイアウトに応じてA4サイズを決定
    const isVertical = currentLayout === 'vertical';
    const a4Width = isVertical ? 210 : 297;  // mm
    const a4Height = isVertical ? 297 : 210; // mm
    const orientation = isVertical ? 'portrait' : 'landscape';
    
    // mm → px 変換（96dpi: 1mm = 3.7795275591px）
    const mmToPx = 3.7795275591;
    const a4WidthPx = Math.round(a4Width * mmToPx);
    const a4HeightPx = Math.round(a4Height * mmToPx);
    
    debug('A4サイズ:', a4Width, 'mm ×', a4Height, 'mm');
    debug('ピクセル:', a4WidthPx, 'px ×', a4HeightPx, 'px');
    
    try {
        // エクスポート専用の設定を適用
        // !importantを上書きするため、既存スタイルを全て削除してから適用
        const tempClass = 'export-mode-final';
        const styleEl = document.createElement('style');
        styleEl.id = 'export-temp-style-final';
        
        // A4サイズを厳密に適用（全ての既存スタイルを上書き）
        // スマホのメディアクエリを上書きして、デスクトップ版と同じスタイルを強制適用
        styleEl.textContent = `
            /* エクスポート時：親要素を完全に白背景・透明化 */
            /* 全てのメディアクエリを上書き */
            #previewWrapper,
            .preview-wrapper {
                background: #ffffff !important;
                background-color: #ffffff !important;
                padding: 0 !important;
                overflow: visible !important;
            }
            
            @media (max-width: 768px) {
                #previewWrapper,
                .preview-wrapper {
                    background: #ffffff !important;
                    background-color: #ffffff !important;
                }
            }
            
            #previewArea {
                background: #ffffff !important;
                background-color: #ffffff !important;
                overflow: visible !important;
            }
            
            /* エクスポート対象のキャンバスを厳密にA4サイズに固定 */
            .${tempClass} {
                position: relative !important;
                width: ${a4WidthPx}px !important;
                height: ${a4HeightPx}px !important;
                min-width: ${a4WidthPx}px !important;
                max-width: ${a4WidthPx}px !important;
                min-height: ${a4HeightPx}px !important;
                max-height: ${a4HeightPx}px !important;
                padding: 20mm !important;
                box-sizing: border-box !important;
                overflow: hidden !important;
                background: #ffffff !important;
                background-color: #ffffff !important;
                display: flex !important;
                flex-direction: column !important;
                margin: 0 !important;
            }
            
            .${tempClass} .document-header {
                flex-shrink: 0 !important;
                padding-bottom: 8px !important;
                margin-bottom: 10px !important;
                border-bottom: 2px solid #2196F3 !important;
            }
            
            /* 詳細度を上げてスマホCSSを確実に上書き */
            .${tempClass}.preview-canvas .document-title {
                font-size: 1.3rem !important;
                font-weight: 700 !important;
                color: #2196F3 !important;
                margin: 0 0 6px 0 !important;
                line-height: 1.2 !important;
            }
            
            .${tempClass}.preview-canvas .document-info {
                display: flex !important;
                flex-direction: row !important;
                justify-content: space-between !important;
                align-items: center !important;
                font-size: 0.85rem !important;
                margin: 0 !important;
                gap: 0 !important;
            }
            
            .${tempClass} .comparison-area {
                flex: 1 !important;
                display: flex !important;
                flex-direction: row !important;
                gap: 15px !important;
                align-items: center !important;
                justify-content: center !important;
                overflow: hidden !important;
                min-height: 0 !important;
            }
            
            .${tempClass}.layout-horizontal .comparison-area {
                flex-direction: row !important;
            }
            
            .${tempClass}.layout-vertical .comparison-area {
                flex-direction: row !important;
            }
            
            .${tempClass} .comparison-item {
                flex: 1 !important;
                display: flex !important;
                flex-direction: column !important;
                align-items: center !important;
                justify-content: center !important;
                min-width: 0 !important;
                min-height: 0 !important;
                max-height: 100% !important;
                overflow: hidden !important;
            }
            
            .${tempClass} .comparison-canvas-wrapper {
                flex: 1 !important;
                display: flex !important;
                align-items: center !important;
                justify-content: center !important;
                width: 100% !important;
                height: 100% !important;
                min-height: 0 !important;
                position: relative !important;
                overflow: hidden !important;
            }
            
            /* 詳細度を上げてスマホCSSを確実に上書き */
            .${tempClass}.preview-canvas .comparison-label {
                position: absolute !important;
                top: 10px !important;
                left: 10px !important;
                /* background は削除（インラインスタイルのbeforeColor/afterColorを優先） */
                color: #ffffff !important;
                padding: 5px 12px !important;
                border-radius: 5px !important;
                font-size: 0.85rem !important;
                font-weight: 600 !important;
                z-index: 10 !important;
            }
            
            .${tempClass} .comparison-canvas {
                max-width: 100% !important;
                max-height: 100% !important;
                width: auto !important;
                height: auto !important;
                object-fit: contain !important;
                display: block !important;
            }
            
            .${tempClass} .metrics-area {
                flex-shrink: 0 !important;
                margin-top: 10px !important;
                padding: 10px !important;
                background: rgba(33, 150, 243, 0.05) !important;
                border-radius: 8px !important;
                border: 1px solid #ddd !important;
            }
            
            /* 詳細度を上げてスマホCSSを確実に上書き */
            .${tempClass}.preview-canvas .metrics-title {
                font-size: 0.9rem !important;
                font-weight: 600 !important;
                margin-bottom: 8px !important;
                color: #333 !important;
            }
            
            .${tempClass}.preview-canvas .metrics-grid {
                display: grid !important;
                grid-template-columns: repeat(2, 1fr) !important;
                gap: 10px !important;
            }
            
            .${tempClass}.preview-canvas .metric-item {
                display: flex !important;
                justify-content: space-between !important;
                padding: 6px 10px !important;
                background: #ffffff !important;
                border-radius: 6px !important;
                border: 1px solid #ddd !important;
                font-size: 0.85rem !important;
            }
            
            .${tempClass} .metric-label {
                font-weight: 500 !important;
                color: #333 !important;
            }
            
            .${tempClass} .metric-value {
                font-weight: 600 !important;
                color: #2196F3 !important;
            }
            
            .${tempClass} .metric-value.improved {
                color: #4CAF50 !important;
            }
            
            /* モバイル用メディアクエリを完全にオーバーライド */
            /* 詳細度を上げてスマホCSSを確実に上書き */
            @media (max-width: 768px) {
                .${tempClass}.preview-canvas .document-info {
                    flex-direction: row !important;
                    font-size: 0.85rem !important;
                    align-items: center !important;
                    gap: 0 !important;
                }
                
                .${tempClass}.preview-canvas .metrics-grid {
                    grid-template-columns: repeat(2, 1fr) !important;
                    gap: 10px !important;
                }
                
                .${tempClass}.preview-canvas .metric-item {
                    flex-direction: row !important;
                    justify-content: space-between !important;
                    font-size: 0.85rem !important;
                    padding: 6px 10px !important;
                }
                
                .${tempClass}.preview-canvas .comparison-label {
                    font-size: 0.85rem !important;
                    padding: 5px 12px !important;
                }
                
                .${tempClass}.preview-canvas .metrics-title {
                    font-size: 0.9rem !important;
                }
                
                .${tempClass}.preview-canvas .document-title {
                    font-size: 1.3rem !important;
                }
            }
        `;
        
        document.head.appendChild(styleEl);
        previewCanvas.classList.add(tempClass);
        
        // DOMの再描画を十分に待つ（モバイルブラウザでは時間がかかる）
        await new Promise(resolve => setTimeout(resolve, 500));
        
        // 実際のサイズをログ出力（デバッグ用）
        const rect = previewCanvas.getBoundingClientRect();
        console.log('🔍 エクスポート前の実測サイズ:');
        console.log('   - getBoundingClientRect:', Math.round(rect.width), 'px ×', Math.round(rect.height), 'px');
        console.log('   - currentLayout:', currentLayout);
        console.log('   - isVertical:', isVertical);
        console.log('   - A4目標サイズ:', a4WidthPx, 'px ×', a4HeightPx, 'px');
        console.log('   - previewCanvas.className:', previewCanvas.className);
        console.log('   - previewCanvas.style.width:', previewCanvas.style.width);
        console.log('   - previewCanvas.style.height:', previewCanvas.style.height);
        
        // 画像間の間隔
        const gapPx = 15;

        
        // html2canvasでキャプチャ
        // scale: 2で高解像度化、PDFには元のA4サイズで配置
        // 重要：previewCanvas自体とその親要素すべての背景を白に強制
        const canvas = await html2canvas(previewCanvas, {
            scale: 2,  // 高解像度化（2倍）
            useCORS: true,
            backgroundColor: '#ffffff',  // 白背景を強制
            logging: false,
            width: a4WidthPx,
            height: a4HeightPx,
            windowWidth: a4WidthPx,
            windowHeight: a4HeightPx,
            onclone: (clonedDoc) => {
                // 🔥 重要: CSSの!importantを上書きするため、setPropertyでpriorityを指定
                // html2canvasがキャプチャする対象要素とその全ての親要素を白に強制
                const clonedCanvas = clonedDoc.getElementById('previewCanvas');
                if (clonedCanvas) {
                    clonedCanvas.style.setProperty('background', '#ffffff', 'important');
                    clonedCanvas.style.setProperty('background-color', '#ffffff', 'important');
                }
                const clonedWrapper = clonedDoc.getElementById('previewWrapper');
                if (clonedWrapper) {
                    clonedWrapper.style.setProperty('background', '#ffffff', 'important');
                    clonedWrapper.style.setProperty('background-color', '#ffffff', 'important');
                }
                const clonedArea = clonedDoc.getElementById('previewArea');
                if (clonedArea) {
                    clonedArea.style.setProperty('background', '#ffffff', 'important');
                    clonedArea.style.setProperty('background-color', '#ffffff', 'important');
                }
                // body要素も白に（念のため）
                if (clonedDoc.body) {
                    clonedDoc.body.style.setProperty('background', '#ffffff', 'important');
                    clonedDoc.body.style.setProperty('background-color', '#ffffff', 'important');
                }
                
                // 全てのdiv要素の背景も白に（徹底対策）
                // ⚠️ 重要: comparison-labelは除外（Before/Afterの背景色を保持）
                const allDivs = clonedDoc.querySelectorAll('div');
                allDivs.forEach(div => {
                    // comparison-labelクラスを持つ要素はスキップ
                    if (div.classList.contains('comparison-label')) {
                        return;
                    }
                    
                    const bgColor = window.getComputedStyle(div).backgroundColor;
                    // グレー系の背景色を検出して白に置き換え
                    if (bgColor === 'rgb(232, 234, 246)' || bgColor === '#E8EAF6' || bgColor.includes('232, 234, 246')) {
                        div.style.setProperty('background', '#ffffff', 'important');
                        div.style.setProperty('background-color', '#ffffff', 'important');
                    }
                });
            }
        });
        
        console.log('📊 html2canvas結果:');
        console.log('  - キャンバスサイズ:', canvas.width, 'x', canvas.height);
        console.log('  - 期待サイズ (scale=2):', a4WidthPx * 2, 'x', a4HeightPx * 2);
        console.log('  - PDFサイズ:', a4Width, 'mm x', a4Height, 'mm');
        
        // 一時スタイルを削除
        previewCanvas.classList.remove(tempClass);
        const tempStyleEl = document.getElementById('export-temp-style-final');
        if (tempStyleEl) {
            tempStyleEl.remove();
        }
        
        const patientName = document.getElementById('patientName').value || '無題';
        const date = document.getElementById('reportDate').value.replace(/-/g, '');
        const filename = `姿勢分析_${patientName}_${date}`;
        
        if (format === 'pdf') {
            const { jsPDF } = window.jspdf;
            const pdf = new jsPDF({ 
                orientation: orientation, 
                unit: 'mm', 
                format: 'a4' 
            });
            
            // PDFのページサイズを確認
            const pageWidth = pdf.internal.pageSize.getWidth();
            const pageHeight = pdf.internal.pageSize.getHeight();
            console.log('📄 PDF実際のページサイズ:', pageWidth, 'mm x', pageHeight, 'mm');
            
            // 画像をPDFに配置
            // 🔥 重要: html2canvasはscale=2で2倍解像度のcanvasを生成
            // しかしPDFには元のA4サイズ（mm）で配置する必要がある
            // canvas.width/heightは2倍だが、PDF上の表示サイズはa4Width/a4Heightで指定
            pdf.addImage(
                canvas.toDataURL('image/jpeg', 0.95), 
                'JPEG', 
                0,  // x位置（余白なし）
                0,  // y位置（余白なし）
                a4Width,  // A4の実際の幅（mm）- pageWidthと同じ
                a4Height  // A4の実際の高さ（mm）- pageHeightと同じ
            );
            
            console.log('📄 PDF addImage パラメータ:');
            console.log('  - x, y:', 0, 0);
            console.log('  - width, height (mm):', a4Width, a4Height);
            console.log('  - canvas actual size (px):', canvas.width, 'x', canvas.height);
            console.log('  - scale factor:', canvas.width / a4WidthPx, 'x', canvas.height / a4HeightPx);
            
            console.log('✅ PDF生成完了:', `${filename}.pdf`);
            pdf.save(`${filename}.pdf`);
        } else {
            // PNG/JPGエクスポート
            const mime = format === 'png' ? 'image/png' : 'image/jpeg';
            console.log(`🖼️ 画像エクスポート (${format.toUpperCase()}):`);
            console.log('  - サイズ:', canvas.width, 'x', canvas.height, 'px');
            console.log('  - A4換算:', Math.round(canvas.width / mmToPx / 2), 'x', Math.round(canvas.height / mmToPx / 2), 'mm');
            
            canvas.toBlob(blob => {
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${filename}.${format}`;
                a.click();
                URL.revokeObjectURL(url);
                console.log('✅ 画像エクスポート完了:', `${filename}.${format}`);
            }, mime, 0.95);
        }
        
        showStatus('エクスポート完了', 'success');
        
    } catch (error) {
        logError('❌ エクスポートエラー:', error);
        showStatus('エクスポート失敗', 'error');
        showToast('エクスポート中にエラーが発生しました', 'error');
    }
}

// ========================================
// A4プレビュー全体のZOOM機能
// ========================================

function setupPreviewZoomControls() {
    const zoomInBtn = document.getElementById('zoomIn');
    const zoomOutBtn = document.getElementById('zoomOut');
    const zoomResetBtn = document.getElementById('zoomReset');
    
    if (!zoomInBtn || !zoomOutBtn || !zoomResetBtn) return;
    
    zoomInBtn.addEventListener('click', () => {
        adjustPreviewZoom(0.1);
    });
    
    zoomOutBtn.addEventListener('click', () => {
        adjustPreviewZoom(-0.1);
    });
    
    zoomResetBtn.addEventListener('click', () => {
        resetPreviewZoom();
    });
    
    console.log('✅ A4プレビューZOOMコントロール設定完了');
}

function adjustPreviewZoom(delta) {
    previewZoomScale = Math.max(0.5, Math.min(2.0, previewZoomScale + delta));
    applyPreviewZoom();
    updatePreviewZoomDisplay();
}

function resetPreviewZoom() {
    previewZoomScale = 1.0;
    applyPreviewZoom();
    updatePreviewZoomDisplay();
    
    // スクロール位置もリセット
    const previewArea = document.getElementById('previewArea');
    if (previewArea) {
        previewArea.scrollTop = 0;
        previewArea.scrollLeft = 0;
    }
}

function applyPreviewZoom() {
    const previewCanvas = document.getElementById('previewCanvas');
    if (previewCanvas) {
        previewCanvas.style.transform = `scale(${previewZoomScale})`;
    }
}

function updatePreviewZoomDisplay() {
    const zoomLevelDisplay = document.getElementById('zoomLevel');
    if (zoomLevelDisplay) {
        zoomLevelDisplay.textContent = `${Math.round(previewZoomScale * 100)}%`;
    }
}

function showPreviewZoomControls() {
    const zoomControls = document.getElementById('zoomControls');
    if (zoomControls) {
        zoomControls.style.display = 'flex';
    }
}

function hidePreviewZoomControls() {
    const zoomControls = document.getElementById('zoomControls');
    if (zoomControls) {
        zoomControls.style.display = 'none';
    }
    resetPreviewZoom();
}
