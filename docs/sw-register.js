// Download updates in the background, show "Update now", and reload only when
// the player asks. Adapted from Plainlet's update controller.

export function setupUpdates({ beforeReload }) {
  const notice = document.querySelector('#update-notice');
  const button = document.querySelector('#update-button');
  const status = document.querySelector('#update-status');
  const menuNotice = document.querySelector('#menu-update');
  const menuButton = document.querySelector('#menu-update-button');
  const menuStatus = document.querySelector('#menu-update-status');
  const offlineStatus = document.querySelector('#offline-status');
  if (!('serviceWorker' in navigator) || !window.isSecureContext) {
    offlineStatus.textContent = 'Online only';
    return;
  }

  let registration;
  let checking;
  let controller = navigator.serviceWorker.controller;
  let newerVersionActive = false;
  let applying = false;
  let reloading = false;
  let activationTimeout;
  let error = '';
  const watchedRegistrations = new WeakSet();
  const watchedWorkers = new WeakSet();

  function renderUpdate() {
    const hidden = !registration?.waiting && !newerVersionActive && !applying && !error;
    const text = error || (applying ? 'Updating…' : 'Update available');
    notice.hidden = hidden;
    menuNotice.hidden = hidden;
    for (const b of [button, menuButton]) {
      b.disabled = applying;
      b.setAttribute('aria-busy', String(applying));
    }
    status.textContent = error ? 'Update failed' : (applying ? 'Updating…' : '');
    menuStatus.textContent = text;
  }

  function reloadKeepingGame() {
    if (reloading) return;
    clearTimeout(activationTimeout);
    if (!beforeReload()) {
      applying = false;
      error = 'Your game could not be saved for the update. Try again in a moment.';
      renderUpdate();
      return;
    }
    reloading = true;
    location.reload();
  }

  function startUpdate() {
    if (applying || reloading) return;
    error = '';
    const waiting = registration?.waiting;
    if (!waiting) {
      if (newerVersionActive) reloadKeepingGame();
      else renderUpdate();
      return;
    }
    applying = true;
    renderUpdate();
    activationTimeout = setTimeout(() => {
      applying = false;
      error = 'The update could not finish. Try again.';
      renderUpdate();
    }, 15000);
    try {
      waiting.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      clearTimeout(activationTimeout);
      applying = false;
      error = 'The update could not start. Try again.';
      renderUpdate();
    }
  }
  button.addEventListener('click', startUpdate);
  menuButton.addEventListener('click', startUpdate);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const nextController = navigator.serviceWorker.controller;
    if ((controller || applying) && nextController && nextController !== controller) newerVersionActive = true;
    controller = nextController;
    if (applying && newerVersionActive) reloadKeepingGame();
    else renderUpdate();
  });

  function watchWorker(worker) {
    if (!worker || watchedWorkers.has(worker)) return;
    watchedWorkers.add(worker);
    const changed = () => {
      renderUpdate();
      if (worker.state === 'installed') setTimeout(renderUpdate, 0);
    };
    worker.addEventListener('statechange', changed);
    changed();
  }

  function checkForUpdates() {
    if (checking || document.hidden || !navigator.onLine) return checking;
    checking = (async () => {
      try {
        registration = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
        if (!watchedRegistrations.has(registration)) {
          watchedRegistrations.add(registration);
          registration.addEventListener('updatefound', () => watchWorker(registration.installing));
        }
        watchWorker(registration.installing);
        renderUpdate();
        if (!registration.installing && !registration.waiting) {
          try { await registration.update(); } catch { /* Retry on return or reconnect. */ }
          watchWorker(registration.installing);
          renderUpdate();
        }
      } catch {
        offlineStatus.textContent = 'Offline play unavailable';
      } finally {
        checking = null;
      }
    })();
    return checking;
  }

  navigator.serviceWorker.ready.then(() => { offlineStatus.textContent = 'Ready to play offline'; });
  window.addEventListener('focus', checkForUpdates);
  window.addEventListener('pageshow', checkForUpdates);
  window.addEventListener('online', checkForUpdates);
  document.addEventListener('visibilitychange', checkForUpdates);
  setInterval(checkForUpdates, 60000);
  checkForUpdates();
}
