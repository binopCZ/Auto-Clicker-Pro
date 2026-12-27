/* Auto Clicker v3.0 — Manifest V3 Service Worker */
importScripts('shared.js');

const { migrateConfig } = globalThis.ACShared;

async function ensureConfig() {
  const saved = await chrome.storage.local.get(['acConfig']);
  const cfg = migrateConfig(saved.acConfig);
  if (!saved.acConfig || saved.acConfig.version !== 3) {
    await chrome.storage.local.set({ acConfig: cfg });
  }
  return cfg;
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureConfig();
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

function setBadge(tabId, state) {
  if (!tabId) return;
  let text = '';
  let color = '#0d9488';

  if (state === 'recording') {
    text = 'REC';
    color = '#ef4444';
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
  if (normalFocused) return normalFocused;

  const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (focused) return focused;

  const [normalAny] = await chrome.tabs.query({ active: true, windowType: 'normal' });
  if (normalAny) return normalAny;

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
    tabUrl: tab.url || '',
  });

  try {
    const res = await chrome.tabs.sendMessage(tab.id, message);
    return attachMeta(res);
  } catch (_) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['shared.js', 'content.js'],
      });
      const res = await chrome.tabs.sendMessage(tab.id, message);
      return attachMeta(res);
    } catch (__) {
      return {
        ok: false,
        error: tab.url && tab.url.startsWith('file://') ? 'file-restricted' : 'inject-failed',
        tabId: tab.id,
        tabUrl: tab.url || '',
      };
    }
  }
}

function stateFromResponse(res) {
  if (!res) return 'idle';
  if (res.recording) return 'recording';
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
    await sendToActiveTab({ type: 'AC_START_PICKER' });
  } else if (command === 'toggle-pause') {
    const res = await sendToActiveTab({ type: 'AC_TOGGLE_PAUSE' });
    if (res && res.tabId) setBadge(res.tabId, stateFromResponse(res));
  } else if (command === 'toggle-hud') {
    await sendToActiveTab({ type: 'AC_TOGGLE_HUD' });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'AC_STATE') {
    const tabId = sender.tab && sender.tab.id;
    const state = msg.state || (msg.paused ? 'paused' : msg.running ? 'running' : 'idle');
    setBadge(tabId, state);
    sendResponse({ ok: true });
    return false;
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
