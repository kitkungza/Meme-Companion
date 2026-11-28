'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const initListeners = new Set();
const updateListeners = new Set();
let pendingInitPayload = null;

ipcRenderer.on('companion:init', (_event, companion) => {
  if (initListeners.size === 0) {
    pendingInitPayload = companion;
    return;
  }
  for (const cb of initListeners) {
    cb(companion);
  }
});

ipcRenderer.on('companion:update', (_event, companion) => {
  if (initListeners.size === 0) {
    pendingInitPayload = companion;
  }
  for (const cb of updateListeners) {
    cb(companion);
  }
});

contextBridge.exposeInMainWorld('companionApi', {
  onInit(cb) {
    if (typeof cb !== 'function') {
      return () => {};
    }
    initListeners.add(cb);
    if (pendingInitPayload !== null) {
      const payload = pendingInitPayload;
      pendingInitPayload = null;
      queueMicrotask(() => {
        if (initListeners.has(cb)) {
          cb(payload);
        }
      });
    }
    return () => {
      initListeners.delete(cb);
    };
  },

  onUpdate(cb) {
    if (typeof cb !== 'function') {
      return () => {};
    }
    updateListeners.add(cb);
    return () => {
      updateListeners.delete(cb);
    };
  },

  setInteractive(interactive) {
    ipcRenderer.send('companion:set-interactive', Boolean(interactive));
  },

  setPosition(x, y) {
    ipcRenderer.send('companion:set-position', { x, y });
  },

  setSize(size) {
    ipcRenderer.send('companion:set-size', size);
  },

  reportMoved(x, y) {
    ipcRenderer.send('companion:report-moved', { x, y });
  },

  reportUpdated(patch) {
    ipcRenderer.send('companion:report-updated', patch);
  },

  openContextMenu() {
    ipcRenderer.send('companion:open-context-menu');
  },

  fetchImageDataUrl(url) {
    return ipcRenderer.invoke('companion:fetch-image-data-url', url);
  },

  fetchJson(url) {
    return ipcRenderer.invoke('companion:fetch-json', url);
  },

  openGallery() {
    ipcRenderer.send('companion:open-gallery');
  },
});
