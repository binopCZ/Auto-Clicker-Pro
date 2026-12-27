/* Auto Clicker — Content Script */
(() => {
  if (window.__acRedesignedLoaded) return;
  window.__acRedesignedLoaded = true;

  let running = false;
  let token = 0;
  let totalClicks = 0;
  let pickerActive = false;

  function sleep(ms, curToken) {
    return new Promise((resolve) =>
      setTimeout(() => resolve(running && token === curToken), ms)
    );
  }

  function nextDelay(baseMs, jitterMs) {
    const safe = Math.max(20, Number(baseMs) || 100);
    if (!jitterMs || jitterMs <= 0) return safe;
    const offset = (Math.random() * 2 - 1) * jitterMs;
    return Math.max(20, Math.round(safe + offset));
  }

  function playBeep(freq = 640) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } catch (_) {}
  }

  function showToast(text) {
    const toast = document.createElement('div');
    toast.textContent = text;
    toast.style.cssText = [
      'position:fixed',
      'bottom:20px',
      'right:20px',
      'padding:10px 14px',
      'border-radius:10px',
      'background:#0f172a',
      'color:#f8fafc',
      'border:1px solid #14b8a6',
      'font:600 13px/1.2 system-ui,sans-serif',
      'z-index:2147483647',
      'box-shadow:0 8px 24px rgba(0,0,0,0.35)',
    ].join(';');
    document.documentElement.appendChild(toast);
    setTimeout(() => toast.remove(), 2200);
  }

  function showRipple(x, y) {
    const dot = document.createElement('div');
    dot.style.cssText = [
      'position:fixed',
      `left:${x}px`,
      `top:${y}px`,
      'width:20px',
      'height:20px',
      'border-radius:999px',
      'border:2px solid #14b8a6',
      'pointer-events:none',
      'z-index:2147483647',
      'transform:translate(-50%,-50%) scale(0.4)',
      'opacity:0.95',
      'transition:transform 420ms cubic-bezier(0.16,1,0.3,1), opacity 420ms ease',
    ].join(';');
    document.documentElement.appendChild(dot);
    requestAnimationFrame(() => {
      dot.style.transform = 'translate(-50%,-50%) scale(2.3)';
      dot.style.opacity = '0';
    });
    setTimeout(() => dot.remove(), 450);
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function performClick(el, cfg) {
    if (!isVisible(el)) return false;

    const rect = el.getBoundingClientRect();
    const x = Math.round(rect.left + rect.width / 2);
    const y = Math.round(rect.top + rect.height / 2);
    const common = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: x,
      clientY: y,
      button: cfg.button === 'right' ? 2 : 0,
    };

    el.dispatchEvent(new PointerEvent('pointerdown', common));
    el.dispatchEvent(new MouseEvent('mousedown', common));
    el.dispatchEvent(new PointerEvent('pointerup', common));
    el.dispatchEvent(new MouseEvent('mouseup', common));

    if (cfg.button === 'right') {
      el.dispatchEvent(new MouseEvent('contextmenu', common));
    } else if (cfg.button === 'double') {
      if (typeof el.click === 'function') el.click();
      else el.dispatchEvent(new MouseEvent('click', common));
      el.dispatchEvent(new MouseEvent('dblclick', common));
    } else {
      if (typeof el.click === 'function') el.click();
      else el.dispatchEvent(new MouseEvent('click', common));
    }

    if (cfg.showRipple) showRipple(x, y);
    totalClicks += 1;
    return true;
  }

  function stopEngine(cfg) {
    running = false;
    token += 1;
    if (cfg && cfg.soundEnabled) playBeep(420);
    chrome.runtime.sendMessage({ type: 'AC_STATE', running: false });
  }

  async function startEngine(cfg) {
    const activeTargets = (cfg.targets || []).filter((t) => t.enabled && t.selector);
    if (!activeTargets.length) return { running: false, error: 'no-targets' };

    token += 1;
    const curToken = token;
    running = true;
    totalClicks = 0;
    if (cfg.soundEnabled) playBeep(720);
    chrome.runtime.sendMessage({ type: 'AC_STATE', running: true });

    const limit = Number(cfg.maxClicks) || 0;

    if (cfg.mode === 'parallel') {
      activeTargets.forEach(async (target) => {
        while (running && token === curToken) {
          if (limit > 0 && totalClicks >= limit) {
            stopEngine(cfg);
            break;
          }
          try {
            const el = document.querySelector(target.selector);
            if (el) performClick(el, cfg);
          } catch (_) {}
          const delay = nextDelay(target.intervalMs || cfg.intervalMs, cfg.jitterMs);
          const ok = await sleep(delay, curToken);
          if (!ok) break;
        }
      });
    } else {
      (async () => {
        while (running && token === curToken) {
          for (const target of activeTargets) {
            if (!running || token !== curToken) break;
            if (limit > 0 && totalClicks >= limit) {
              stopEngine(cfg);
              break;
            }
            try {
              const el = document.querySelector(target.selector);
              if (el) performClick(el, cfg);
            } catch (_) {}
            const delay = nextDelay(cfg.intervalMs, cfg.jitterMs);
            const ok = await sleep(delay, curToken);
            if (!ok) break;
          }
        }
      })();
    }

    return { running: true, totalClicks: 0 };
  }

  function isUnique(selector) {
    try {
      return document.querySelectorAll(selector).length === 1;
    } catch (_) {
      return false;
    }
  }

  function buildSelector(el) {
    if (el.id) {
      const byId = '#' + CSS.escape(el.id);
      if (isUnique(byId)) return byId;
    }
    const testId = el.getAttribute && el.getAttribute('data-testid');
    if (testId) {
      const byTest = `[data-testid="${CSS.escape(testId)}"]`;
      if (isUnique(byTest)) return byTest;
    }

    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift('#' + CSS.escape(cur.id));
        const candidate = parts.join(' > ');
        if (isUnique(candidate)) return candidate;
        break;
      }

      const parent = cur.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter(
          (c) => c.tagName === cur.tagName
        );
        if (sameTag.length > 1) {
          part += `:nth-of-type(${sameTag.indexOf(cur) + 1})`;
        }
      }

      parts.unshift(part);
      const candidate = parts.join(' > ');
      if (isUnique(candidate)) return candidate;
      cur = parent;
    }
    return parts.join(' > ');
  }

  function startPicker() {
    if (pickerActive) return;
    pickerActive = true;

    const hoverBox = document.createElement('div');
    hoverBox.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #14b8a6;background:rgba(20,184,166,0.16);border-radius:6px;transition:all 50ms ease;';
    document.documentElement.appendChild(hoverBox);

    const banner = document.createElement('div');
    banner.textContent = 'Auto Clicker: Klikni na prvek pro přidání • ESC = zrušit';
    banner.style.cssText = [
      'position:fixed',
      'top:14px',
      'left:50%',
      'transform:translateX(-50%)',
      'padding:8px 14px',
      'border-radius:999px',
      'background:#0f172a',
      'color:#f8fafc',
      'border:1px solid #14b8a6',
      'font:600 12px/1.2 system-ui,sans-serif',
      'z-index:2147483647',
      'pointer-events:none',
      'box-shadow:0 6px 20px rgba(0,0,0,0.35)',
    ].join(';');
    document.documentElement.appendChild(banner);

    const blockEvent = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };

    const onMove = (e) => {
      const el = e.target;
      if (!el || el === hoverBox || el === banner) return;
      const r = el.getBoundingClientRect();
      hoverBox.style.left = r.left + 'px';
      hoverBox.style.top = r.top + 'px';
      hoverBox.style.width = r.width + 'px';
      hoverBox.style.height = r.height + 'px';
    };

    const onClick = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const target = e.target;
      const selector = buildSelector(target);
      const rawText = (
        target.innerText ||
        target.value ||
        target.getAttribute('aria-label') ||
        target.tagName ||
        'Cíl'
      ).trim();
      const label = rawText.replace(/\s+/g, ' ').slice(0, 24) || 'Vybraný cíl';
      cleanup();

      const store = await chrome.storage.local.get(['acConfig']);
      const cfg = store.acConfig || { targets: [], intervalMs: 100 };
      cfg.targets = Array.isArray(cfg.targets) ? cfg.targets : [];
      cfg.targets.push({
        id: 't_' + Date.now(),
        label,
        selector,
        intervalMs: cfg.intervalMs || 100,
        enabled: true,
      });
      await chrome.storage.local.set({ acConfig: cfg });
      showRipple(e.clientX, e.clientY);
      showToast(`Přidán cíl: ${label}`);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') {
        cleanup();
        showToast('Výběr cíle zrušen');
      }
    };

    function cleanup() {
      pickerActive = false;
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mousedown', blockEvent, true);
      document.removeEventListener('pointerdown', blockEvent, true);
      document.removeEventListener('mouseup', blockEvent, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      hoverBox.remove();
      banner.remove();
    }

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('mousedown', blockEvent, true);
    document.addEventListener('pointerdown', blockEvent, true);
    document.addEventListener('mouseup', blockEvent, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'AC_STATUS') {
      sendResponse({ running, totalClicks });
      return true;
    }
    if (msg.type === 'AC_START_PICKER') {
      startPicker();
      sendResponse({ ok: true });
      return true;
    }
    if (msg.type === 'AC_TOGGLE') {
      chrome.storage.local.get(['acConfig']).then((store) => {
        const cfg = store.acConfig || {};
        if (running) {
          stopEngine(cfg);
          sendResponse({ running: false, totalClicks });
        } else {
          startEngine(cfg).then((res) => sendResponse(res));
        }
      });
      return true;
    }
  });
})();
