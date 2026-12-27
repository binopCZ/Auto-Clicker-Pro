/* Auto Clicker v4.1 — Manifest V3 Service Worker */
importScripts('shared.js', 'i18n.js');

const S = globalThis.ACShared;

async function ensureConfig() {
  const saved = await chrome.storage.local.get(['acConfig']);
  const cfg = S.migrateConfig(saved.acConfig);
  if (!saved.acConfig || saved.acConfig.version !== 3 || !saved.acConfig.lang) {
    await chrome.storage.local.set({ acConfig: cfg });
  }
  return cfg;
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureConfig();
  try {
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    for (const tab of tabs) {
      if (!tab.id || isRestrictedUrl(tab.url)) continue;
      chrome.scripting
        .executeScript({
          target: { tabId: tab.id },
          files: ['shared.js', 'i18n.js', 'content.js'],
        })
        .catch(() => {});
    }
  } catch (_) {}
});

function isRestrictedUrl(url = '') {
  if (!url) return false;
  return (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('view-source:') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

// --- Chrome Debugger Trusted Click Support (isTrusted: true) ---
const attachedTabs = new Set();
const attachPending = new Map();

async function ensureDebugger(tabId) {
  if (!tabId || !chrome.debugger) return { ok: false, error: 'unsupported' };
  if (attachedTabs.has(tabId)) return { ok: true };
  if (attachPending.has(tabId)) return attachPending.get(tabId);

  const p = (async () => {
    try {
      await chrome.debugger.attach({ tabId }, '1.3');
      attachedTabs.add(tabId);
      return { ok: true };
    } catch (err) {
      const msg = err && err.message ? err.message : '';
      // If somehow already attached to this extension, mark as attached.
      if (/Another debugger is already attached/i.test(msg)) {
        return { ok: false, error: 'already-attached', detail: msg };
      }
      return { ok: false, error: 'attach-failed', detail: msg };
    } finally {
      attachPending.delete(tabId);
    }
  })();
  attachPending.set(tabId, p);
  return p;
}

async function detachDebugger(tabId) {
  if (!tabId || !chrome.debugger || !attachedTabs.has(tabId)) {
    attachedTabs.delete(tabId);
    return { ok: true };
  }
  attachedTabs.delete(tabId);
  try {
    await chrome.debugger.detach({ tabId });
  } catch (_) {}
  return { ok: true };
}

function cdpButtonParams(button) {
  switch (button) {
    case 'right':
      return { cdpBtn: 'right', pressedMask: 2 };
    case 'middle':
      return { cdpBtn: 'middle', pressedMask: 4 };
    default:
      return { cdpBtn: 'left', pressedMask: 1 };
  }
}

async function dispatchTrustedMouseClick(tabId, x, y, button = 'left') {
  const att = await ensureDebugger(tabId);
  if (!att.ok) return att;

  const target = { tabId };
  const safeX = Number(x) || 0;
  const safeY = Number(y) || 0;
  const { cdpBtn, pressedMask } = cdpButtonParams(button);

  try {
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: safeX,
      y: safeY,
      button: 'none',
      buttons: 0,
    });

    if (button === 'double') {
      for (let clickCount = 1; clickCount <= 2; clickCount += 1) {
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
          type: 'mousePressed',
          x: safeX,
          y: safeY,
          button: 'left',
          buttons: 1,
          clickCount,
        });
        await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          x: safeX,
          y: safeY,
          button: 'left',
          buttons: 0,
          clickCount,
        });
      }
    } else {
      await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: safeX,
        y: safeY,
        button: cdpBtn,
        buttons: pressedMask,
        clickCount: 1,
      });
      await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: safeX,
        y: safeY,
        button: cdpBtn,
        buttons: 0,
        clickCount: 1,
      });
    }
    return { ok: true };
  } catch (err) {
    attachedTabs.delete(tabId);
    return { ok: false, error: 'dispatch-failed', detail: err && err.message ? err.message : '' };
  }
}

if (chrome.debugger && chrome.debugger.onDetach) {
  chrome.debugger.onDetach.addListener((source, reason) => {
    const tabId = source && source.tabId;
    if (!tabId) return;
    attachedTabs.delete(tabId);
    if (reason === 'canceled_by_user') {
      chrome.tabs.sendMessage(tabId, { type: 'AC_STOP', reason: 'debugger-canceled' }).catch(() => {});
    }
  });
}

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => {
    attachedTabs.delete(tabId);
  });
}

function setBadge(tabId, state) {
  if (!tabId) return;
  let text = '';
  let color = '#0d9488';

  if (state === 'recording') {
    text = 'REC';
    color = '#ef4444';
  } else if (state === 'picking') {
    text = 'ADD';
    color = '#06b6d4';
  } else if (state === 'paused') {
    text = 'II';
    color = '#f59e0b';
  } else if (state === 'running' || state === true) {
    text = 'ON';
    color = '#10b981';
  }

  chrome.action.setBadgeText({ tabId, text });
  chrome.action.setBadgeBackgroundColor({ tabId, color });
}

async function getActiveTab() {
  const [normalFocused] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true,
    windowType: 'normal',
  });
  if (normalFocused && !String(normalFocused.url || '').startsWith('chrome-extension://')) {
    return normalFocused;
  }

  const normalActive = await chrome.tabs.query({ active: true, windowType: 'normal' });
  const webTab = normalActive.find(
    (t) => t && t.url && !t.url.startsWith('chrome-extension://')
  );
  if (webTab) return webTab;
  if (normalActive[0]) return normalActive[0];

  const fallback = await chrome.tabs.query({ active: true, currentWindow: true });
  return fallback[0] || null;
}

async function sendToActiveTab(message) {
  const tab = await getActiveTab();
  if (!tab || !tab.id) return { ok: false, error: 'no-tab' };
  if (isRestrictedUrl(tab.url)) return { ok: false, error: 'restricted', tabUrl: tab.url || '' };

  const attachMeta = (res) => ({
    ...(res || { ok: false }),
    tabId: tab.id,
    tabUrl: tab.url || (res && res.pageUrl) || '',
    windowId: tab.windowId,
  });

  try {
    const res = await chrome.tabs.sendMessage(tab.id, message);
    return attachMeta(res);
  } catch (_) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['shared.js', 'i18n.js', 'content.js'],
      });
      const res = await chrome.tabs.sendMessage(tab.id, message);
      return attachMeta(res);
    } catch (__) {
      return {
        ok: false,
        error: tab.url && tab.url.startsWith('file://') ? 'file-restricted' : 'inject-failed',
        tabId: tab.id,
        tabUrl: tab.url || '',
        windowId: tab.windowId,
      };
    }
  }
}

function stateFromResponse(res) {
  if (!res) return 'idle';
  if (res.recording) return 'recording';
  if (res.pickerActive) return 'picking';
  if (res.running && res.paused) return 'paused';
  if (res.running) return 'running';
  return 'idle';
}

chrome.commands.onCommand.addListener(async (command) => {
  await ensureConfig();
  if (command === 'toggle-clicking') {
    const res = await sendToActiveTab({ type: 'AC_TOGGLE' });
    if (res && res.tabId) setBadge(res.tabId, stateFromResponse(res));
  } else if (command === 'pick-target') {
    const res = await sendToActiveTab({ type: 'AC_TOGGLE_PICKER' });
    if (res && res.tabId) setBadge(res.tabId, stateFromResponse(res));
  } else if (command === 'toggle-pause') {
    const res = await sendToActiveTab({ type: 'AC_TOGGLE_PAUSE' });
    if (res && res.tabId) setBadge(res.tabId, stateFromResponse(res));
  } else if (command === 'toggle-hud') {
    await sendToActiveTab({ type: 'AC_TOGGLE_HUD' });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'AC_STATE') {
    const tabId = sender.tab && sender.tab.id;
    const state = msg.state || (msg.paused ? 'paused' : msg.running ? 'running' : 'idle');
    setBadge(tabId, state);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'AC_DEBUGGER_ATTACH') {
    const tabId = sender.tab && sender.tab.id;
    ensureDebugger(tabId).then((res) => sendResponse(res));
    return true;
  }

  if (msg.type === 'AC_DEBUGGER_DETACH') {
    const tabId = sender.tab && sender.tab.id;
    detachDebugger(tabId).then((res) => sendResponse(res));
    return true;
  }

  if (msg.type === 'AC_TRUSTED_CLICK') {
    const tabId = sender.tab && sender.tab.id;
    dispatchTrustedMouseClick(tabId, msg.x, msg.y, msg.button).then((res) => sendResponse(res));
    return true;
  }

  if (msg.type === 'AC_SAVE_RECORDED_STEPS') {
    const steps = Array.isArray(msg.steps) ? msg.steps : [];
    const pageUrl = msg.pageUrl || (sender.tab && sender.tab.url) || '';
    if (!steps.length) {
      sendResponse({ ok: true, saved: 0 });
      return false;
    }
    chrome.storage.local
      .get(['acConfig'])
      .then(async (store) => {
        const cfg = S.migrateConfig(store.acConfig);
        const { profile } = S.resolveActiveProfile(cfg, pageUrl);
        profile.targets.push(...steps.map((s, idx) => S.normalizeTarget(s, idx)));
        await chrome.storage.local.set({ acConfig: cfg });
        if (sender.tab && sender.tab.id) setBadge(sender.tab.id, 'idle');
        sendResponse({ ok: true, saved: steps.length });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'AC_TO_TAB') {
    sendToActiveTab(msg.payload).then((res) => {
      if (
        res &&
        res.tabId &&
        (typeof res.running === 'boolean' || typeof res.recording === 'boolean')
      ) {
        setBadge(res.tabId, stateFromResponse(res));
      }
      sendResponse(res || { ok: false });
    });
    return true;
  }

  if (msg.type === 'AC_ACTIVE_TAB_INFO') {
    getActiveTab().then((tab) => {
      sendResponse({
        ok: Boolean(tab),
        tabId: tab ? tab.id : null,
        windowId: tab ? tab.windowId : null,
        url: tab ? tab.url || '' : '',
        title: tab ? tab.title || '' : '',
        restricted: tab ? isRestrictedUrl(tab.url) : true,
      });
    });
    return true;
  }

  if (msg.type === 'AC_OPEN_SIDEPANEL') {
    getActiveTab().then(async (tab) => {
      try {
        if (chrome.sidePanel && chrome.sidePanel.open && tab && tab.windowId) {
          await chrome.sidePanel.open({ windowId: tab.windowId });
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: 'unsupported' });
        }
      } catch (_) {
        sendResponse({ ok: false, error: 'open-failed' });
      }
    });
    return true;
  }
});
