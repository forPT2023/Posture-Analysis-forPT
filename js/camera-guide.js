const CAPTURE_ASPECT_RATIO = 3 / 4;
const CAMERA_READY_TIMEOUT = 7000;
const CAMERA_PERMISSION_TIMEOUT = 25000;

function getCameraFrame(width, height) {
    const frameWidth = Math.min(width, height * CAPTURE_ASPECT_RATIO);
    const frameHeight = frameWidth / CAPTURE_ASPECT_RATIO;
    return {
        x: (width - frameWidth) / 2,
        y: Math.max(0, (height - frameHeight) / 2),
        width: frameWidth,
        height: frameHeight
    };
}

class CameraGuide {
    constructor(targetType, { plane, side, cervical, reference, onCapture, onChooseFile }) {
        this.targetType = targetType;
        this.plane = plane;
        this.side = side;
        this.cervical = cervical;
        this.reference = reference;
        this.onCapture = onCapture;
        this.onChooseFile = onChooseFile;
        this.stream = null;
        this.active = false;
        this.requestId = 0;
        this.modal = null;
        this.stopOnPageHide = () => this.close();
    }

    show() {
        CameraGuide.current?.close();
        this.createModal();
        CameraGuide.current = this;
        this.active = true;
        this.modal.showModal();
        window.addEventListener('pagehide', this.stopOnPageHide);
        return this.startCamera();
    }

    createModal() {
        const modal = document.createElement('dialog');
        modal.id = 'cameraGuideModal';
        modal.className = 'camera-modal';
        modal.setAttribute('aria-labelledby', 'cameraGuideTitle');
        modal.innerHTML = [
            '<header class="camera-guide-header">',
            '  <h2 id="cameraGuideTitle"></h2>',
            '  <p id="cameraGuideText" class="camera-guide-text"></p>',
            '</header>',
            '<div class="camera-container">',
            '  <div class="camera-frame">',
            '    <video class="camera-video" autoplay muted playsinline aria-label="カメラの映像"></video>',
            '    <img class="camera-reference" alt="" hidden>',
            '    <div class="camera-center-guide" aria-hidden="true"></div>',
            '  </div>',
            '</div>',
            '<div class="camera-guide-footer">',
            '  <p class="camera-state" role="status"></p>',
            '  <label class="camera-reference-control" hidden>',
            '    Before写真の濃さ <input type="range" min="0" max="65" value="30">',
            '  </label>',
            '  <div class="camera-controls">',
            '    <button type="button" class="camera-button camera-cancel" autofocus>キャンセル</button>',
            '    <button type="button" class="camera-button camera-choose">画像を選ぶ</button>',
            '    <button type="button" class="camera-button camera-retry" hidden>再試行</button>',
            '    <button type="button" class="camera-button camera-shutter" disabled>撮影</button>',
            '  </div>',
            '</div>'
        ].join('\n');

        this.modal = modal;
        this.video = modal.querySelector('video');
        this.video.muted = true;
        this.captureButton = modal.querySelector('.camera-shutter');
        this.retryButton = modal.querySelector('.camera-retry');
        this.status = modal.querySelector('.camera-state');
        modal.querySelector('h2').textContent = this.targetType === 'before'
            ? 'Before（施術前）を撮影' : 'After（施術後）を撮影';
        let guide = '体の中心を中央線に合わせ、頭から足までを枠内に収めてください。';
        if (this.plane === 'sagittal') {
            guide = '被写体の' + (this.side === 'right' ? '右' : '左') + '側を撮影し、耳を中央線に合わせてください。';
            guide += this.cervical ? '頭と肩を枠内に収めます。' : '頭から足までを枠内に収めます。';
        }
        modal.querySelector('#cameraGuideText').textContent =
            guide + '前後でカメラの高さ・距離・向きをそろえてください。';
        if (this.reference) {
            const overlay = modal.querySelector('.camera-reference');
            const control = modal.querySelector('.camera-reference-control');
            const slider = control.querySelector('input');
            overlay.hidden = false;
            overlay.src = this.reference;
            control.hidden = false;
            slider.addEventListener('input', () => {
                overlay.style.opacity = Number(slider.value) / 100;
            });
        }

        modal.addEventListener('cancel', event => {
            event.preventDefault();
            this.close();
        });
        modal.querySelector('.camera-cancel').addEventListener('click', () => this.close());
        modal.querySelector('.camera-choose').addEventListener('click', () => {
            this.close();
            this.onChooseFile();
        });
        this.retryButton.addEventListener('click', () => this.startCamera());
        this.captureButton.addEventListener('click', () => this.capture());
        document.body.appendChild(modal);
    }

    async startCamera() {
        const requestId = ++this.requestId;
        this.releaseCamera();
        this.captureButton.disabled = true;
        this.retryButton.hidden = true;
        this.status.textContent = 'カメラを準備しています。許可を求められた場合は確認してください。';

        try {
            if (!navigator.mediaDevices?.getUserMedia) {
                throw new Error('この環境では撮影できません。画像を選択してください。');
            }
            await this.requestStream(requestId);
            if (!this.active || requestId !== this.requestId) return;
            await this.waitForVideoFrame();
            if (!this.active || requestId !== this.requestId) return;
            this.captureButton.disabled = false;
            this.status.textContent = this.reference
                ? 'Before写真に体の位置と大きさを合わせてから撮影してください。'
                : '向きと位置を確認してから撮影してください。';
        } catch (error) {
            if (!this.active || requestId !== this.requestId) return;
            this.releaseCamera();
            this.status.textContent = this.cameraErrorMessage(error);
            this.retryButton.hidden = false;
        }
    }

    requestStream(requestId) {
        return new Promise((resolve, reject) => {
            const finish = (error) => {
                clearTimeout(timer);
                this.cancelStreamRequest = null;
                if (error) reject(error);
                else resolve();
            };
            const timer = setTimeout(() => {
                finish(new Error('カメラの許可を確認できませんでした。再試行するか、画像を選択してください。'));
            }, CAMERA_PERMISSION_TIMEOUT);
            this.cancelStreamRequest = () => finish(new Error('カメラの起動を中止しました。'));

            Promise.resolve().then(() => {
                if (!this.active || requestId !== this.requestId) return null;
                return navigator.mediaDevices.getUserMedia({
                    video: {
                        facingMode: { ideal: 'environment' },
                        width: { ideal: 1920 },
                        height: { ideal: 1080 }
                    },
                    audio: false
                });
            }).then(stream => {
                if (!stream) return;
                if (!this.active || requestId !== this.requestId || !this.cancelStreamRequest) {
                    stream.getTracks().forEach(track => track.stop());
                    return;
                }
                this.stream = stream;
                finish();
            }, error => {
                if (this.active && requestId === this.requestId && this.cancelStreamRequest) finish(error);
            });
        });
    }

    waitForVideoFrame() {
        const video = this.video;
        return new Promise((resolve, reject) => {
            const finish = error => {
                clearTimeout(timer);
                video.removeEventListener('loadeddata', ready);
                video.removeEventListener('canplay', ready);
                video.removeEventListener('error', failed);
                this.cancelVideoReady = null;
                if (error) reject(error);
                else resolve();
            };
            const ready = () => {
                if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) finish();
            };
            const failed = () => finish(new Error('カメラの映像を表示できませんでした。'));
            const timer = setTimeout(() => {
                finish(new Error('カメラの映像を確認できませんでした。再試行するか、画像を選択してください。'));
            }, CAMERA_READY_TIMEOUT);

            this.cancelVideoReady = () => finish(new Error('カメラの起動を中止しました。'));
            video.addEventListener('loadeddata', ready);
            video.addEventListener('canplay', ready);
            video.addEventListener('error', failed);
            video.srcObject = this.stream;
            ready();
        });
    }

    capture() {
        if (!this.active || !this.stream || this.captureButton.disabled) return;
        this.captureButton.disabled = true;
        this.status.textContent = '撮影した画像を準備しています。';

        try {
            const frame = getCameraFrame(this.video.videoWidth, this.video.videoHeight);
            const units = Math.floor(Math.min(frame.height, 4096) / 4);
            if (units < 1) throw new Error('映像がまだ準備できていません。');
            const canvas = document.createElement('canvas');
            canvas.width = units * 3;
            canvas.height = units * 4;
            canvas.getContext('2d').drawImage(this.video, frame.x, frame.y, frame.width, frame.height,
                0, 0, canvas.width, canvas.height);
            canvas.toBlob(blob => {
                if (!this.active) return;
                if (!blob) {
                    this.showCaptureError();
                    return;
                }
                const file = new File([blob], 'posture-camera.jpg', { type: 'image/jpeg' });
                this.close();
                this.onCapture(file);
            }, 'image/jpeg', 0.95);
        } catch (error) {
            this.showCaptureError();
        }
    }

    showCaptureError() {
        this.captureButton.disabled = false;
        this.status.textContent = '画像を作成できませんでした。もう一度撮影するか、画像を選択してください。';
    }

    releaseCamera() {
        this.cancelStreamRequest?.();
        this.cancelVideoReady?.();
        this.stream?.getTracks().forEach(track => track.stop());
        this.stream = null;
        if (this.video) this.video.srcObject = null;
    }

    close() {
        if (!this.active) return;
        this.active = false;
        ++this.requestId;
        window.removeEventListener('pagehide', this.stopOnPageHide);
        this.releaseCamera();
        if (this.modal.open) this.modal.close();
        this.modal.remove();
        if (CameraGuide.current === this) CameraGuide.current = null;
    }

    cameraErrorMessage(error) {
        switch (error.name) {
            case 'NotAllowedError':
            case 'SecurityError':
                return 'カメラを使うには、ブラウザでこのサイトのカメラ使用を許可するか、画像を選択してください。';
            case 'NotFoundError':
                return 'カメラが見つかりません。接続を確認するか、画像を選択してください。';
            case 'NotReadableError':
                return 'カメラを使用できません。他のアプリでの使用を終了するか、画像を選択してください。';
            default:
                return error.message || 'カメラを起動できませんでした。再試行するか、画像を選択してください。';
        }
    }
}

window.CameraGuide = CameraGuide;
