const CROP_ASPECT_RATIO = 3 / 4;
const MAX_CROP_DIMENSION = 4096;
let cropModalState = null;

function initImageCropModal() {
    if (document.getElementById('imageCropModal')) return;

    const modal = document.createElement('dialog');
    modal.id = 'imageCropModal';
    modal.className = 'crop-modal';
    modal.setAttribute('aria-labelledby', 'imageCropTitle');
    modal.innerHTML = [
        '<div class="crop-modal-content">',
        '  <header class="crop-modal-header">',
        '    <h2 id="imageCropTitle">画像のトリミング (3:4)</h2>',
        '    <button type="button" class="crop-close-btn" aria-label="キャンセル" autofocus>×</button>',
        '  </header>',
        '  <div class="crop-modal-body">',
        '    <div class="crop-canvas-container">',
        '      <img id="cropImage" alt="選択した画像">',
        '      <div id="cropArea" class="crop-area" role="group" aria-label="切り抜き範囲" aria-describedby="cropHelp" tabindex="0" hidden>',
        '        <span class="crop-handle crop-handle-nw" data-corner="nw"></span>',
        '        <span class="crop-handle crop-handle-ne" data-corner="ne"></span>',
        '        <span class="crop-handle crop-handle-sw" data-corner="sw"></span>',
        '        <span class="crop-handle crop-handle-se" data-corner="se"></span>',
        '      </div>',
        '    </div>',
        '    <p id="cropHelp">枠をドラッグして位置と大きさを調整します。キーボードでは矢印キーで移動、＋・－キーでサイズ変更できます。</p>',
        '    <p id="cropStatus" role="status" hidden></p>',
        '  </div>',
        '  <footer class="crop-modal-footer">',
        '    <button type="button" class="crop-btn crop-btn-secondary crop-rotate" disabled>右に90°回転</button>',
        '    <button type="button" class="crop-btn crop-btn-secondary crop-skip" disabled>切り抜きなしで使う</button>',
        '    <button type="button" class="crop-btn crop-btn-primary crop-apply" disabled>切り抜きを適用</button>',
        '  </footer>',
        '</div>'
    ].join('\n');
    document.body.appendChild(modal);

    const cropArea = modal.querySelector('#cropArea');
    modal.addEventListener('cancel', event => {
        event.preventDefault();
        closeCropModal();
    });
    modal.querySelector('.crop-close-btn').addEventListener('click', () => closeCropModal());
    modal.querySelector('.crop-rotate').addEventListener('click', rotateCropImage);
    modal.querySelector('.crop-skip').addEventListener('click', () => closeCropModal(cropModalState?.source));
    modal.querySelector('.crop-apply').addEventListener('click', applyCrop);
    cropArea.addEventListener('pointerdown', startCropDrag);
    cropArea.addEventListener('pointermove', moveCropDrag);
    cropArea.addEventListener('pointerup', endCropDrag);
    cropArea.addEventListener('pointercancel', endCropDrag);
    cropArea.addEventListener('lostpointercapture', endCropDrag);
    cropArea.addEventListener('keydown', handleCropKeys);
}

function openCropModal(imageData, type, callback, onError) {
    closeCropModal();
    initImageCropModal();
    const modal = document.getElementById('imageCropModal');
    const image = modal.querySelector('#cropImage');
    const area = modal.querySelector('#cropArea');
    const status = modal.querySelector('#cropStatus');
    const controls = modal.querySelectorAll('.crop-modal-footer button');
    cropModalState = { modal, image, area, status, controls, callback, onError };
    modal.querySelector('h2').textContent = (type === 'before' ? 'Before' : 'After') + '画像のトリミング (3:4)';
    modal.showModal();
    loadCropSource(imageData);
}

function loadCropSource(source) {
    const state = cropModalState;
    state.source = source;
    state.crop = null;
    state.drag = null;
    state.area.hidden = true;
    state.controls.forEach(button => { button.disabled = true; });
    setCropStatus('画像を読み込んでいます。');
    state.image.onload = () => {
        if (cropModalState !== state) return;
        const { naturalWidth, naturalHeight } = state.image;
        if (!naturalWidth || !naturalHeight) {
            state.image.onerror();
            return;
        }
        state.crop = getInitialCrop(naturalWidth, naturalHeight);
        refreshCropArea();
        state.controls.forEach(button => { button.disabled = false; });
        setCropStatus('');
    };
    state.image.onerror = () => {
        if (cropModalState !== state) return;
        closeCropModal();
        state.onError?.('画像を開けませんでした。JPEGまたはPNGで保存し直してお試しください。');
    };
    state.image.src = source;
}

function getInitialCrop(imageWidth, imageHeight) {
    const width = Math.min(imageWidth, imageHeight * CROP_ASPECT_RATIO);
    const height = width / CROP_ASPECT_RATIO;
    return { x: (imageWidth - width) / 2, y: Math.max(0, (imageHeight - height) / 2), width, height };
}

function moveCropRect(crop, dx, dy, imageWidth, imageHeight) {
    return {
        ...crop,
        x: clampCrop(crop.x + dx, 0, imageWidth - crop.width),
        y: clampCrop(crop.y + dy, 0, imageHeight - crop.height)
    };
}

function resizeCropRect(crop, corner, dx, dy, imageWidth, imageHeight) {
    const west = corner.endsWith('w');
    const north = corner.startsWith('n');
    const anchorX = west ? crop.x + crop.width : crop.x;
    const anchorY = north ? crop.y + crop.height : crop.y;
    const maxWidth = Math.min(west ? anchorX : imageWidth - anchorX,
        (north ? anchorY : imageHeight - anchorY) * CROP_ASPECT_RATIO);
    // Project a diagonal drag onto the fixed 3:4 resize direction.
    const horizontal = west ? -dx : dx;
    const vertical = north ? -dy : dy;
    const widthDelta = (horizontal + vertical / CROP_ASPECT_RATIO) / (1 + 1 / CROP_ASPECT_RATIO ** 2);
    const minWidth = Math.min(maxWidth, Math.max(3, getInitialCrop(imageWidth, imageHeight).width * 0.12));
    const width = clampCrop(crop.width + widthDelta, minWidth, maxWidth);
    const height = width / CROP_ASPECT_RATIO;
    return { x: west ? anchorX - width : anchorX, y: north ? anchorY - height : anchorY, width, height };
}

function clampCrop(value, min, max) {
    return Math.max(min, Math.min(value, max));
}

function refreshCropArea() {
    const { area, image, crop } = cropModalState;
    // Natural-image coordinates stay the same when the phone rotates or the viewport resizes.
    area.style.left = 100 * crop.x / image.naturalWidth + '%';
    area.style.top = 100 * crop.y / image.naturalHeight + '%';
    area.style.width = 100 * crop.width / image.naturalWidth + '%';
    area.style.height = 100 * crop.height / image.naturalHeight + '%';
    area.hidden = false;
}

function startCropDrag(event) {
    if (!cropModalState?.crop || event.button !== 0 || cropModalState.drag) return;
    const { image, area, crop } = cropModalState;
    const display = image.getBoundingClientRect();
    if (display.width <= 0 || display.height <= 0) return;
    event.preventDefault();
    area.focus({ preventScroll: true });
    area.setPointerCapture(event.pointerId);
    cropModalState.drag = {
        id: event.pointerId, x: event.clientX, y: event.clientY,
        corner: event.target.dataset.corner, display, crop
    };
}

function moveCropDrag(event) {
    if (cropModalState?.drag?.id !== event.pointerId) return;
    const { image, area, drag } = cropModalState;
    const display = image.getBoundingClientRect();
    if (Math.abs(display.width - drag.display.width) > 1 || Math.abs(display.height - drag.display.height) > 1) {
        area.releasePointerCapture(event.pointerId);
        endCropDrag(event);
        return;
    }
    const dx = (event.clientX - drag.x) * image.naturalWidth / display.width;
    const dy = (event.clientY - drag.y) * image.naturalHeight / display.height;
    cropModalState.crop = drag.corner
        ? resizeCropRect(drag.crop, drag.corner, dx, dy, image.naturalWidth, image.naturalHeight)
        : moveCropRect(drag.crop, dx, dy, image.naturalWidth, image.naturalHeight);
    refreshCropArea();
}

function endCropDrag(event) {
    if (cropModalState?.drag?.id === event.pointerId) cropModalState.drag = null;
}

function handleCropKeys(event) {
    if (!cropModalState?.crop) return;
    const { crop, image } = cropModalState;
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    const step = Math.max(1, height / (event.shiftKey ? 20 : 100));
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];

    if (direction) {
        cropModalState.crop = moveCropRect(crop, direction[0] * step, direction[1] * step, width, height);
    } else if (['+', '=', '-'].includes(event.key)) {
        const maxWidth = getInitialCrop(width, height).width;
        const newWidth = clampCrop(crop.width + (event.key === '-' ? -step : step), Math.min(maxWidth, Math.max(3, maxWidth * 0.12)), maxWidth);
        const newHeight = newWidth / CROP_ASPECT_RATIO;
        cropModalState.crop = moveCropRect({ x: crop.x, y: crop.y, width: newWidth, height: newHeight },
            (crop.width - newWidth) / 2, (crop.height - newHeight) / 2, width, height);
    } else {
        return;
    }
    event.preventDefault();
    refreshCropArea();
}

function makeCropCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

function serializeCropCanvas(canvas) {
    const format = /^data:image\/png[;,]/i.test(cropModalState.source) ? 'image/png' : 'image/jpeg';
    const source = canvas.toDataURL(format, 0.95);
    if (!source.startsWith('data:image/')) throw new Error('Empty canvas');
    return source;
}

function rotateCropImage() {
    if (!cropModalState?.crop) return;
    try {
        const { image } = cropModalState;
        const scale = Math.min(1, MAX_CROP_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = makeCropCanvas(Math.max(1, Math.round(image.naturalHeight * scale)),
            Math.max(1, Math.round(image.naturalWidth * scale)));
        const ctx = canvas.getContext('2d');
        ctx.translate(canvas.width, 0);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(image, 0, 0, canvas.height, canvas.width);
        loadCropSource(serializeCropCanvas(canvas));
    } catch (error) {
        setCropStatus('画像を回転できませんでした。元の向きのまま切り抜くか、別の画像を選択してください。');
    }
}

function applyCrop() {
    if (!cropModalState?.crop) return;
    try {
        const { image, crop } = cropModalState;
        const units = Math.max(1, Math.floor(Math.min(crop.height, MAX_CROP_DIMENSION) / 4));
        const canvas = makeCropCanvas(units * 3, units * 4);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, crop.x, crop.y, crop.width, crop.height, 0, 0, canvas.width, canvas.height);
        closeCropModal(serializeCropCanvas(canvas));
    } catch (error) {
        setCropStatus('切り抜き画像を作成できませんでした。切り抜きなしで使うか、別の画像を選択してください。');
    }
}

function setCropStatus(message) {
    const { status } = cropModalState;
    status.textContent = message;
    status.hidden = !message;
}

function closeCropModal(acceptedSource) {
    if (!cropModalState) return;
    const { modal, image, callback } = cropModalState;
    cropModalState = null;
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    if (modal.open) modal.close();
    if (acceptedSource) callback?.(acceptedSource);
}
