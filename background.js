/* Auto Clicker — Manifest V3 Service Worker */
const DEFAULT_CONFIG = {
  theme: 'dark',
  mode: 'sequential',
  intervalMs: 100,
  jitterMs: 15,
  button: 'left',
  maxClicks: 0,
  showRipple: true,
  soundEnabled: false,
  targets: [],
};

chrome.runtime.onInstalled.addListener(async () => {
  const saved = await chrome.storage.local.get(['acConfig']);
  if (!saved.acConfig) {
    await chrome.storage.local.set({ acConfig: DEFAULT_CONFIG });
  }
});

function isRestrictedUrl(url = '') {
  return (
    !url ||
    url.startsWith('chrome://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chromewebstore.google.com')
  );
}

function setBadge(tabId, running) {
  if (!tabId) return;
  chrome.action.setBadgeText({ tabId, text: running ? 'ON' : '' });
  chrome.action.setBadgeBackgroundColor({
    tabId,
    color: running ? '#10b981' : '#0d9488',
  });
}

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return { ok: false, error: 'no-tab' };
  if (isRestrictedUrl(tab.url)) return { ok: false, error: 'restricted' };

  try {
    const res = await chrome.tabs.sendMessage(tab.id, message);
    return { ...res, tabId: tab.id };
  } catch (_) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js'],
      });
      const res = await chrome.tabs.sendMessage(tab.id, message);
      return { ...res, tabId: tab.id };
    } catch (__) {
      return { ok: false, error: 'inject-failed' };
    }
  }
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'toggle-clicking') {
    const res = await sendToActiveTab({ type: 'AC_TOGGLE' });
    if (res && res.tabId) setBadge(res.tabId, Boolean(res.running));
  } else if (command === 'pick-target') {
    await sendToActiveTab({ type: 'AC_START_PICKER' });
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'AC_STATE') {
    const tabId = sender.tab && sender.tab.id;
    setBadge(tabId, Boolean(msg.running));
    sendResponse({ ok: true });
  } else if (msg.type === 'AC_TO_TAB') {
    sendToActiveTab(msg.payload).then((res) => {
      if (res && res.tabId && typeof res.running === 'boolean') {
        setBadge(res.tabId, res.running);
      }
      sendResponse(res || { ok: false });
    });
    return true;
  }
});
