/* Auto Clicker v4.2.0 — Manifest V3 Service Worker */
importScripts('shared.js', 'i18n.js');

const S = globalThis.ACShared;

async function ensureConfig() {
  const saved = await chrome.storage.local.get(['acConfig']);
  const cfg = S.migrateConfig(saved.acConfig);
  const hasLegacyTrustedClick = Boolean(
    saved.acConfig &&
      (saved.acConfig.trustedClick ||
        (Array.isArray(saved.acConfig.profiles) &&
          saved.acConfig.profiles.some((profile) =>
            profile && Object.prototype.hasOwnProperty.call(profile, 'trustedClick')
          )))
  );
  if (!saved.acConfig || saved.acConfig.version !== 3 || !saved.acConfig.lang || hasLegacyTrustedClick) {
    await chrome.storage.local.set({ acConfig: cfg });
  }
  return cfg;
}

// Do not inject into every open tab. Page access is granted on demand by activeTab.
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
    } catch (err) {
      const detail = err && err.message ? err.message : '';
      const needsActiveTab = /cannot access (?:contents of|the page)|permission to access|not allowed to access/i.test(detail);
      return {
        ok: false,
        error: tab.url && tab.url.startsWith('file://')
          ? 'file-restricted'
          : needsActiveTab
            ? 'active-tab-required'
            : 'inject-failed',
        detail,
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
  if (msg.type === 'AC_OPEN_APP_WINDOW') {
    chrome.windows.create({
      url: chrome.runtime.getURL('popup.html'),
      type: 'popup',
      width: 420,
      height: 760,
      focused: true,
    }).then(
      (appWindow) => sendResponse({ ok: Boolean(appWindow && appWindow.id), windowId: appWindow && appWindow.id }),
      () => sendResponse({ ok: false, error: 'open-app-failed' })
    );
    return true;
  }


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
