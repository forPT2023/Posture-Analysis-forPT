// ランドマークの手動調整
const LANDMARK_NAMES = {
    0: '鼻', 2: '左目', 5: '右目', 7: '左耳', 8: '右耳',
    11: '左肩', 12: '右肩', 23: '左股関節', 24: '右股関節',
    25: '左膝', 26: '右膝', 27: '左足首', 28: '右足首',
    29: '左かかと', 30: '右かかと', 31: '左つま先', 32: '右つま先'
};

let selectedLandmarkIndex = -1;
let landmarkEditorOpener = null;

function copyLandmarks(landmarks) {
    return landmarks.map(point => point ? { ...point } : point);
}

function openLandmarkEditor() {
    if (!beforePose?.poseLandmarks || !afterPose?.poseLandmarks) return;
    const modal = document.getElementById('landmarkEditorModal');
    if (!modal || modal.classList.contains('show')) return;

    landmarkEditorOpener = document.activeElement;
    originalLandmarks = {
        before: copyLandmarks(beforePose.automaticLandmarks || beforePose.poseLandmarks),
        after: copyLandmarks(afterPose.automaticLandmarks || afterPose.poseLandmarks)
    };
    editingLandmarks = {
        before: copyLandmarks(beforePose.poseLandmarks),
        after: copyLandmarks(afterPose.poseLandmarks)
    };

    const resetButton = document.getElementById('landmarkEditorReset');
    if (resetButton) {
        resetButton.textContent = beforePose.automaticLandmarks && afterPose.automaticLandmarks
            ? '自動検出に戻す' : '今回の編集前に戻す';
    }

    modal.classList.add('show');
    selectLandmarkEditorTab('before');
    document.getElementById('landmarkEditorClose')?.focus();
}

function getVisibleLandmarks() {
    if (selectedPlane === 'frontal') return [0, 2, 5, 7, 8, 11, 12, 23, 24];
    if (cervicalModeEnabled) return getMeasurementLandmarkIndices();
    return facingSide === 'right' ? [0, 8, 12, 24, 26, 28, 30, 32] : [0, 7, 11, 23, 25, 27, 29, 31];
}

function getEditorPoint(landmark, width, height) {
    if (!landmark || !Number.isFinite(landmark.x) || !Number.isFinite(landmark.y)) return null;

    // Keep uncertain points just inside the canvas so they can be selected.
    return {
        x: Math.max(0, Math.min(1, landmark.x)) * width,
        y: Math.max(0, Math.min(1, landmark.y)) * height
    };
}

function selectLandmarkEditorTab(tab) {
    editingTab = tab;
    selectedLandmarkIndex = -1;

    const modal = document.getElementById('landmarkEditorModal');
    modal.querySelectorAll('.tab-btn').forEach(button => {
        const active = button.dataset.target === tab;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
    });

    populateLandmarkSelector();
    drawLandmarkEditor();
}

function populateLandmarkSelector() {
    const selector = document.getElementById('landmarkPoint');
    const landmarks = editingLandmarks?.[editingTab];
    if (!selector || !landmarks) return;

    const options = getVisibleLandmarks()
        .filter(index => getEditorPoint(landmarks[index], 1, 1))
        .map(index => {
            const option = document.createElement('option');
            option.value = index;
            option.textContent = LANDMARK_NAMES[index];
            return option;
        });
    selector.replaceChildren(...options);
    selector.disabled = options.length === 0;
    if (!options.some(option => Number(option.value) === selectedLandmarkIndex)) {
        selectedLandmarkIndex = options.length ? Number(options[0].value) : -1;
    }
    selector.value = String(selectedLandmarkIndex);
    describeLandmarkSelection();
}

function describeLandmarkSelection() {
    const name = LANDMARK_NAMES[selectedLandmarkIndex];
    const info = document.getElementById('landmarkInfo');
    if (!info) return;

    if (!name) {
        info.textContent = '調整できる点がありません。写真を撮り直してください。';
        return;
    }

    const point = editingLandmarks?.[editingTab]?.[selectedLandmarkIndex];
    const status = point?.manuallyAdjusted ? '手動調整済み'
        : isUsableLandmark(point) ? '自動検出' : '検出が不確か';
    info.textContent = `${name}（${status}）。見えない部位は撮り直してください。`;
}

function drawLandmarkEditor() {
    const canvas = document.getElementById('landmarkCanvas');
    const image = editingTab === 'before' ? beforeImage : afterImage;
    const landmarks = editingLandmarks?.[editingTab];
    if (!canvas || !image || !landmarks) return;

    const imageWidth = image.naturalWidth || image.width;
    const imageHeight = image.naturalHeight || image.height;
    const ratio = Math.min(1, 700 / Math.max(imageWidth, imageHeight));
    const width = Math.max(1, Math.floor(imageWidth * ratio));
    const height = Math.max(1, Math.floor(imageHeight * ratio));
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, width, height);

    const indices = getVisibleLandmarks();
    // Draw the selected marker last so overlap does not hide it.
    const drawOrder = indices.filter(index => index !== selectedLandmarkIndex);
    if (indices.includes(selectedLandmarkIndex)) drawOrder.push(selectedLandmarkIndex);
    for (const index of drawOrder) {
        const point = getEditorPoint(landmarks[index], width, height);
        if (!point) continue;

        const { x, y } = point;
        const usable = isUsableLandmark(landmarks[index]);
        const selected = index === selectedLandmarkIndex;
        ctx.beginPath();
        ctx.arc(x, y, selected ? 12 : 8, 0, 2 * Math.PI);
        ctx.fillStyle = usable ? '#dff4ff' : '#fff2d8';
        ctx.fill();
        ctx.strokeStyle = selected ? '#0866b1' : usable ? '#24536c' : '#a34f00';
        ctx.lineWidth = selected ? 4 : 2;
        ctx.stroke();
        if (!usable) {
            ctx.fillStyle = '#783600';
            ctx.font = 'bold 12px sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('?', x, y);
        }
    }
}

function moveSelectedLandmark(x, y, canvas) {
    const point = editingLandmarks?.[editingTab]?.[selectedLandmarkIndex];
    if (!point) return;

    const nextX = Math.max(0, Math.min(1, x / canvas.width));
    const nextY = Math.max(0, Math.min(1, y / canvas.height));
    if (Math.abs(point.x - nextX) < 1e-6 && Math.abs(point.y - nextY) < 1e-6) return;

    point.x = nextX;
    point.y = nextY;
    point.manuallyAdjusted = true;
    describeLandmarkSelection();
    drawLandmarkEditor();
}

function setupLandmarkDrag(canvas) {
    let drag = null;
    const eventPoint = (event, rect = canvas.getBoundingClientRect()) => ({
        x: (event.clientX - rect.left) * canvas.width / rect.width,
        y: (event.clientY - rect.top) * canvas.height / rect.height
    });

    canvas.addEventListener('pointerdown', event => {
        if (drag || !event.isPrimary || event.button !== 0) return;
        const landmarks = editingLandmarks?.[editingTab];
        if (!landmarks) return;

        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const { x, y } = eventPoint(event, rect);
        let nearest = -1;
        let minimum = 24;
        for (const index of getVisibleLandmarks()) {
            const point = getEditorPoint(landmarks[index], canvas.width, canvas.height);
            if (!point) continue;

            const distance = Math.hypot((x - point.x) * rect.width / canvas.width, (y - point.y) * rect.height / canvas.height);
            if (distance < minimum) {
                minimum = distance;
                nearest = index;
            }
        }
        if (nearest < 0) return;

        selectedLandmarkIndex = nearest;
        const selector = document.getElementById('landmarkPoint');
        if (selector) selector.value = String(nearest);
        const point = getEditorPoint(landmarks[nearest], canvas.width, canvas.height);
        drag = { id: event.pointerId, tab: editingTab, index: nearest, x: x - point.x, y: y - point.y };
        canvas.setPointerCapture(event.pointerId);
        canvas.focus();
        event.preventDefault();
        describeLandmarkSelection();
        drawLandmarkEditor();
    });

    canvas.addEventListener('pointermove', event => {
        if (drag?.id !== event.pointerId || drag.tab !== editingTab || drag.index !== selectedLandmarkIndex) return;
        const { x, y } = eventPoint(event);
        moveSelectedLandmark(x - drag.x, y - drag.y, canvas);
    });

    for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        canvas.addEventListener(eventName, event => {
            if (drag?.id === event.pointerId) drag = null;
        });
    }

    canvas.addEventListener('keydown', event => {
        const point = getEditorPoint(editingLandmarks?.[editingTab]?.[selectedLandmarkIndex], canvas.width, canvas.height);
        if (!point) return;

        const offsets = { ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1] };
        const offset = offsets[event.key];
        if (!offset) return;

        const step = event.shiftKey ? 5 : 1;
        moveSelectedLandmark(point.x + offset[0] * step, point.y + offset[1] * step, canvas);
        event.preventDefault();
    });
}

function applyLandmarkEdits() {
    if (!editingLandmarks || !beforePose || !afterPose) return;
    beforePose.poseLandmarks = editingLandmarks.before;
    afterPose.poseLandmarks = editingLandmarks.after;
    displayResults();
}

function closeLandmarkEditor() {
    const modal = document.getElementById('landmarkEditorModal');
    if (!modal) return;
    modal.classList.remove('show');
    editingLandmarks = null;
    originalLandmarks = null;
    selectedLandmarkIndex = -1;
    const opener = landmarkEditorOpener?.isConnected ? landmarkEditorOpener : document.getElementById('editLandmarksBtn');
    opener?.focus();
    landmarkEditorOpener = null;
}

document.addEventListener('DOMContentLoaded', () => {
    const modal = document.getElementById('landmarkEditorModal');
    const canvas = document.getElementById('landmarkCanvas');
    const selector = document.getElementById('landmarkPoint');
    if (!modal || !canvas || !selector) return;

    document.getElementById('editLandmarksBtn')?.addEventListener('click', openLandmarkEditor);
    document.getElementById('landmarkEditorClose')?.addEventListener('click', closeLandmarkEditor);
    modal.querySelectorAll('.tab-btn').forEach(button => {
        button.addEventListener('click', () => selectLandmarkEditorTab(button.dataset.target));
    });

    selector.addEventListener('change', () => {
        selectedLandmarkIndex = Number(selector.value);
        describeLandmarkSelection();
        drawLandmarkEditor();
        canvas.focus();
    });

    document.getElementById('landmarkEditorReset')?.addEventListener('click', () => {
        if (!originalLandmarks) return;
        editingLandmarks = {
            before: copyLandmarks(originalLandmarks.before),
            after: copyLandmarks(originalLandmarks.after)
        };
        populateLandmarkSelector();
        drawLandmarkEditor();
    });

    document.getElementById('landmarkEditorApply')?.addEventListener('click', () => {
        applyLandmarkEdits();
        closeLandmarkEditor();
    });

    modal.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeLandmarkEditor();
        } else if (event.key === 'Tab') {
            const items = [...modal.querySelectorAll('button:not(:disabled), select:not(:disabled), canvas[tabindex]')];
            const first = items[0];
            const last = items.at(-1);
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
            }
        }
    });

    setupLandmarkDrag(canvas);
});
