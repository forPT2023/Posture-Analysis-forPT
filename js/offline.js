// App updates and preparation for use without a connection.
(function () {
    const serviceWorker = navigator.serviceWorker;
    const setup = document.getElementById('offlineSetup');
    const status = document.getElementById('offlineStatus');
    const prepare = document.getElementById('prepareOfflineBtn');
    const preparation = document.getElementById('offlinePreparation');
    const guide = document.getElementById('offlineTestGuide');
    const update = document.getElementById('appUpdate');
    const apply = document.getElementById('applyAppUpdate');
    if (!setup || !status || !prepare || !preparation || !guide || !update || !apply) return;

    function showUnavailable() {
        preparation.hidden = true;
        status.textContent = 'オフライン利用を準備できません。iPhoneはSafari、AndroidはChromeの通常タブで開いてください。';
    }

    if (!serviceWorker) {
        showUnavailable();
        return;
    }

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
        preparation.hidden = result.ready;
        guide.hidden = !result.ready;
        if (result.ready) status.textContent = '準備完了。このブラウザでオフライン分析ができます。';
        else if (result.failed) status.textContent = '準備できませんでした。通信と端末の空き容量を確認して再試行してください。';
        else status.textContent = '未準備です。接続した状態で上のボタンを押してください。';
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
        let busy = false;
        const runOfflineAction = async (type, busyMessage) => {
            if (busy) return;
            busy = true;
            prepare.disabled = true;
            status.textContent = busyMessage;
            try {
                showOfflineStatus(await send(registration.active, type));
            } catch (_) {
                showOfflineStatus({ ready: false, failed: true });
            } finally {
                busy = false;
                prepare.disabled = false;
            }
        };
        const refresh = () => runOfflineAction('OFFLINE_STATUS', '準備状況を確認しています…');
        setup.addEventListener('toggle', () => {
            if (setup.open) void refresh();
        });
        if (setup.open) void refresh();
        prepare.addEventListener('click', () =>
            runOfflineAction('PREPARE_OFFLINE', '分析モデルを保存しています… このページを開いたままお待ちください。')
        );
    }).catch(showUnavailable);
})();
