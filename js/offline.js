// App updates and preparation for use without a connection.
(function () {
    const serviceWorker = navigator.serviceWorker;
    if (!serviceWorker) return;

    const setup = document.getElementById('offlineSetup');
    const status = document.getElementById('offlineStatus');
    const prepare = document.getElementById('prepareOfflineBtn');
    const update = document.getElementById('appUpdate');
    const apply = document.getElementById('applyAppUpdate');
    setup.hidden = false;

    function send(worker, type) {
        return new Promise((resolve, reject) => {
            const channel = new MessageChannel();
            const timer = setTimeout(() => {
                channel.port1.close();
                reject(new Error('Offline preparation did not respond.'));
            }, 120000);
            channel.port1.onmessage = event => {
                clearTimeout(timer);
                channel.port1.close();
                resolve(event.data);
            };
            worker.postMessage({ type }, [channel.port2]);
        });
    }

    function showOfflineStatus(result) {
        if (result.ready) status.textContent = '準備完了。保存したファイルの読み込みと写真分析ができます。';
        else if (result.failed) status.textContent = '準備できませんでした。通信と端末の空き容量を確認して再試行してください。';
        else status.textContent = 'オンラインで準備が必要です。';
    }

    let reloading = false;
    serviceWorker.addEventListener('controllerchange', () => {
        if (reloading) window.location.reload();
    });

    serviceWorker.register('/sw.js').then(registration => {
        const offerUpdate = () => {
            if (registration.waiting && serviceWorker.controller) update.hidden = false;
        };
        offerUpdate();
        registration.addEventListener('updatefound', () => {
            registration.installing?.addEventListener('statechange', offerUpdate);
        });
        apply.addEventListener('click', () => {
            const worker = registration.waiting;
            if (!worker || analysisInProgress || !mayReplaceProject()) return;
            reloading = true;
            apply.disabled = true;
            worker.postMessage({ type: 'SKIP_WAITING' });
        });
        return serviceWorker.ready;
    }).then(registration => {
        const refresh = async () => {
            try {
                const result = await send(registration.active, 'OFFLINE_STATUS');
                showOfflineStatus(result);
            } catch (_) {
                status.textContent = 'オフラインの準備状況を確認できませんでした。';
            } finally {
                prepare.disabled = false;
            }
        };
        setup.addEventListener('toggle', () => {
            if (setup.open && prepare.disabled && !status.textContent) void refresh();
        });
        if (setup.open) void refresh();
        prepare.addEventListener('click', async () => {
            prepare.disabled = true;
            status.textContent = '分析モデルを保存しています…';
            try {
                showOfflineStatus(await send(registration.active, 'PREPARE_OFFLINE'));
            } catch (_) {
                showOfflineStatus({ failed: true });
            } finally {
                prepare.disabled = false;
            }
        });
    }).catch(() => {
        status.textContent = 'このブラウザではオフライン利用を準備できません。';
    });
})();
