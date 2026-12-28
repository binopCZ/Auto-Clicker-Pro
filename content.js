/* Auto Clicker v4.2.0 — Content Engine, Multi-Target Picker, Recorder, Safety Guards & Mini-HUD */
(() => {
  if (typeof window.__acV3Alive === 'function') {
    try {
      if (window.__acV3Alive()) return;
    } catch (_) {}
    try {
      if (typeof window.__acV3Teardown === 'function') window.__acV3Teardown();
    } catch (_) {}
  }
  window.__acV3Alive = () => {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  };

  const S = globalThis.ACShared;
  const I18N = globalThis.ACI18n;

  // --- Runtime state ---
  let running = false;
  let paused = false;
  let recording = false;
  let pickerActive = false;
  let token = 0;
  let activeCfg = null;
  let activeProfile = null;
  let activeLang = 'en';

  const tr = (key, vars = null) => (I18N ? I18N.t(activeLang, key, vars) : key);
  const trp = (n, k1, kf, km, vars = {}) =>
    I18N ? I18N.tp(activeLang, n, k1, kf, km, vars) : String(n);

  try {
    chrome.storage.local.get(['acConfig']).then((st) => {
      if (st && st.acConfig) {
        activeLang = I18N ? I18N.normLang(st.acConfig.lang) : 'en';
      }
    }).catch(() => {});
  } catch (_) {}

  let totalClicks = 0;
  let completedCycles = 0;
  let healTotal = 0;
  let sessionHeals = {};
  let activeStepIndex = -1;
  let activeAction = ''; // '' | 'countdown'
  let countdownLeft = 0;
  let startedAt = 0;
  let elapsedBeforePause = 0;
  let clickTimestamps = [];
  let driftSamples = [];
  let sparkline = [];
  let sparkTimer = null;
  let hudVisible = false;
  let hudPos = { right: 20, bottom: 20 };

  let lastRippleAt = 0;
  let activeRipples = 0;
  const styleVisibilityCache = new WeakMap();

  let audioCtx = null;
  let hudHost = null;
  let hudShadow = null;
  let hudRefs = null;
  let countdownHost = null;
  let safetyTeardownFn = null;
  let stopPickerFn = null;
  let stopRecordFn = null;

  const HUD_ID = '__ac_v3_hud_host__';

  // --- Audio & feedback ---
  function playBeep(freq = 640, duration = 0.07) {
    try {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.045, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start();
      osc.stop(audioCtx.currentTime + duration);
    } catch (_) {}
  }

  function showToast(text, accent = '#10b981') {
    const existing = document.querySelectorAll('[data-ac-toast]');
    if (existing.length > 2) existing[0].remove();

    const toast = document.createElement('div');
    toast.setAttribute('data-ac-toast', '1');
    toast.textContent = text;
    toast.style.cssText = [
      'position:fixed',
      'bottom:76px',
      'right:20px',
      'padding:9px 14px',
      'border-radius:12px',
      'background:rgba(11,15,23,0.94)',
      'backdrop-filter:blur(14px)',
      '-webkit-backdrop-filter:blur(14px)',
      'color:#f1f5f9',
      `border:1px solid ${accent}66`,
      'font:600 12.5px/1.25 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif',
      'z-index:2147483647',
      'pointer-events:none',
      'box-shadow:0 12px 32px rgba(0,0,0,0.45)',
      'opacity:0',
      'transform:translateY(6px)',
      'transition:opacity 180ms ease,transform 180ms ease',
    ].join(';');
    document.documentElement.appendChild(toast);
    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateY(0)';
    });
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(4px)';
      setTimeout(() => toast.remove(), 220);
    }, 2400);
  }

  function showRipple(x, y, color = '#10b981', throttle = false) {
    if (throttle) {
      const now = performance.now();
      if (now - lastRippleAt < 70 || activeRipples >= 8) return;
      lastRippleAt = now;
    }
    activeRipples += 1;

    // Use a tiny Shadow DOM overlay so page-wide CSS cannot hide or restyle
    // the click indicator. The host is fixed at the actual click coordinates.
    const markerHost = document.createElement('div');
    markerHost.setAttribute('data-ac-overlay', '1');
    markerHost.setAttribute('aria-hidden', 'true');
    markerHost.style.cssText = [
      'all:initial',
      'position:fixed',
      `left:${x}px`,
      `top:${y}px`,
      'width:0',
      'height:0',
      'overflow:visible',
      'pointer-events:none',
      'z-index:2147483647',
      'contain:layout style',
    ].join(';');

    const shadow = markerHost.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; pointer-events: none; }
      .ring {
        position: absolute;
        left: 0;
        top: 0;
        width: 20px;
        height: 20px;
        box-sizing: border-box;
        border: 3px solid var(--ac-ripple-color, #10b981);
        border-radius: 50%;
        background: color-mix(in srgb, var(--ac-ripple-color, #10b981) 18%, transparent);
        box-shadow:
          0 0 0 2px #fff,
          0 0 0 4px #080b10,
          0 0 18px 5px var(--ac-ripple-color, #10b981);
        opacity: .98;
        transform: translate(-50%, -50%) scale(.45);
        transition:
          transform 560ms cubic-bezier(.16, 1, .3, 1),
          opacity 560ms ease;
        will-change: transform, opacity;
      }
      .center {
        position: absolute;
        left: 0;
        top: 0;
        width: 12px;
        height: 12px;
        box-sizing: border-box;
        border: 2px solid #080b10;
        border-radius: 50%;
        background: #fff;
        box-shadow:
          0 0 0 2px #fff,
          0 1px 9px 2px rgba(0, 0, 0, .9);
        transform: translate(-50%, -50%) scale(.72);
        opacity: 1;
        transition:
          transform 160ms cubic-bezier(.2, .8, .2, 1),
          opacity 180ms ease;
        will-change: transform, opacity;
      }
      .core {
        position: absolute;
        left: 50%;
        top: 50%;
        width: 4px;
        height: 4px;
        border-radius: 50%;
        background: #080b10;
        transform: translate(-50%, -50%);
      }
    `;
    markerHost.style.setProperty('--ac-ripple-color', color);

    const ring = document.createElement('div');
    ring.className = 'ring';
    const center = document.createElement('div');
    center.className = 'center';
    const core = document.createElement('span');
    core.className = 'core';
    center.appendChild(core);
    shadow.append(style, ring, center);
    document.documentElement.appendChild(markerHost);

    requestAnimationFrame(() => {
      ring.style.transform = 'translate(-50%, -50%) scale(2.75)';
      ring.style.opacity = '0';
      center.style.transform = 'translate(-50%, -50%) scale(1)';
    });

    setTimeout(() => {
      center.style.opacity = '0';
      center.style.transform = 'translate(-50%, -50%) scale(.78)';
    }, 390);

    setTimeout(() => {
      activeRipples = Math.max(0, activeRipples - 1);
      markerHost.remove();
    }, 620);
  }

  function isOwnOverlay(node) {
    if (!node || !node.nodeType) return false;
    if (node === hudHost) return true;
    if (node.closest && (node.closest(`#${HUD_ID}`) || node.closest('[data-ac-overlay]'))) {
      return true;
    }
    if (
      node.getAttribute &&
      (node.getAttribute('data-ac-overlay') || node.getAttribute('data-ac-toast'))
    ) {
      return true;
    }
    return false;
  }

  // --- Visibility & Shadow DOM Helpers ---
  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = window.getComputedStyle(el);
    return (
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      Number(style.opacity) !== 0
    );
  }

  function getVisibleRectFast(el) {
    if (!el || !el.isConnected) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const now = performance.now();
    const cached = styleVisibilityCache.get(el);
    if (cached && now - cached.ts < 150) {
      return cached.ok ? rect : null;
    }
    const style = window.getComputedStyle(el);
    const ok =
      style.visibility !== 'hidden' &&
      style.display !== 'none' &&
      Number(style.opacity) !== 0;
    styleVisibilityCache.set(el, { ok, ts: now });
    return ok ? rect : null;
  }

  function getElementText(el) {
    if (!el) return '';
    return (
      (typeof el.innerText === 'string' ? el.innerText : el.textContent) ||
      el.value ||
      (el.getAttribute && el.getAttribute('aria-label')) ||
      (el.getAttribute && el.getAttribute('title')) ||
      ''
    )
      .trim()
      .replace(/\s+/g, ' ');
  }

  function promoteInteractiveTarget(el, exact = false) {
    if (!el || exact || !el.closest) return el;
    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    const innerTags = new Set([
      'svg',
      'path',
      'circle',
      'rect',
      'line',
      'polyline',
      'polygon',
      'g',
      'use',
      'span',
      'i',
      'b',
      'strong',
      'em',
      'small',
      'img',
      'p',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
    ]);
    if (!innerTags.has(tag)) return el;
    const interactive = el.closest(
      'button, a, [role="button"], [role="menuitem"], [role="tab"], label'
    );
    if (interactive && !isOwnOverlay(interactive)) {
      return interactive;
    }

    // Also promote inner labels/headings inside clickable div containers (e.g. CPS click pads)
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    let cur = el.parentElement;
    for (let depth = 0; depth < 4 && cur; depth += 1) {
      if (cur === document.body || cur === document.documentElement || isOwnOverlay(cur)) break;
      const r = cur.getBoundingClientRect();
      if (r.width > vw * 0.9 || r.height > vh * 0.85 || r.width * r.height > vw * vh * 0.65) {
        break;
      }
      if (r.width >= 24 && r.height >= 24) {
        const cursor = window.getComputedStyle(cur).cursor;
        const idCls = `${cur.id || ''} ${typeof cur.className === 'string' ? cur.className : ''}`.toLowerCase();
        if (
          cursor === 'pointer' ||
          typeof cur.onclick === 'function' ||
          cur.hasAttribute('onclick') ||
          cur.hasAttribute('tabindex') ||
          /(click|pad|area|box|btn|button|tap|target|zone)/.test(idCls)
        ) {
          return cur;
        }
      }
      cur = cur.parentElement;
    }
    return el;
  }

  function queryShadowChain(selector, root = document) {
    if (!selector) return null;
    const parts = selector
      .split('>>>')
      .map((p) => p.trim())
      .filter(Boolean);
    if (!parts.length) return null;
    let ctx = root;
    for (let i = 0; i < parts.length; i++) {
      let el = null;
      try {
        el = ctx.querySelector(parts[i]);
      } catch (_) {
        return null;
      }
      if (!el) return null;
      if (i === parts.length - 1) return el;
      if (el.shadowRoot) {
        ctx = el.shadowRoot;
      } else {
        return null;
      }
    }
    return null;
  }

  function findInOpenShadows(cssSelector, root = document, depth = 0, budget = { left: 180 }) {
    if (depth > 4 || budget.left <= 0) return null;
    let found = null;
    try {
      found = root.querySelector(cssSelector);
    } catch (_) {
      return null;
    }
    if (found) return found;

    const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
    for (let i = 0; i < all.length && budget.left > 0; i++) {
      const node = all[i];
      if (node.shadowRoot) {
        budget.left -= 1;
        const inner = findInOpenShadows(cssSelector, node.shadowRoot, depth + 1, budget);
        if (inner) return inner;
      }
    }
    return null;
  }

  function queryByXPath(xpath) {
    try {
      const res = document.evaluate(
        xpath,
        document,
        null,
        XPathResult.FIRST_ORDERED_NODE_TYPE,
        null
      );
      return res.singleNodeValue || null;
    } catch (_) {
      return null;
    }
  }

  function findByText(spec) {
    if (!spec) return null;
    let tag = '*';
    let wanted = spec;
    const sep = spec.indexOf('::');
    if (sep !== -1) {
      tag = spec.slice(0, sep).trim() || '*';
      wanted = spec.slice(sep + 2).trim();
    }
    const lower = wanted.toLowerCase();
    if (!lower) return null;

    const candidates = document.querySelectorAll(
      tag === '*'
        ? 'button,a,[role="button"],[role="menuitem"],input[type="submit"],label,span,div'
        : tag
    );
    let fallbackMatch = null;
    for (let i = 0; i < candidates.length && i < 600; i++) {
      const el = candidates[i];
      if (isOwnOverlay(el) || !isVisible(el)) continue;
      const txt = getElementText(el).toLowerCase();
      if (!txt) continue;
      if (txt === lower) return el;
      if (!fallbackMatch && txt.includes(lower) && txt.length < lower.length + 24) {
        fallbackMatch = el;
      }
    }
    return fallbackMatch;
  }

  function resolveFallback(fb) {
    if (!fb || !fb.value) return null;
    switch (fb.kind) {
      case 'testid':
      case 'id':
      case 'aria':
      case 'attr':
      case 'css':
        return queryShadowChain(fb.value) || findInOpenShadows(fb.value);
      case 'xpath':
        return queryByXPath(fb.value);
      case 'text':
        return findByText(fb.value);
      default:
        return queryShadowChain(fb.value);
    }
  }

  function findElementSmart(target) {
    if (!target || !target.selector) return { el: null, healed: false, kind: null };

    let el = queryShadowChain(target.selector);
    if (el && el.isConnected) {
      return { el, healed: false, kind: 'primary' };
    }

    if (target.inShadow && !target.selector.includes('>>>')) {
      el = findInOpenShadows(target.selector);
      if (el) return { el, healed: true, kind: 'shadow' };
    }

    const fallbacks = Array.isArray(target.fallbacks) ? target.fallbacks : [];
    for (const fb of fallbacks) {
      const hit = resolveFallback(fb);
      if (hit && hit.isConnected) {
        return { el: hit, healed: true, kind: fb.kind };
      }
    }

    return { el: null, healed: false, kind: null };
  }

  // --- Smart Selector & Fallback Builder ---
  function isUniqueIn(selector, root = document) {
    try {
      return root.querySelectorAll(selector).length === 1;
    } catch (_) {
      return false;
    }
  }

  function buildSingleRootSelector(el, root = document) {
    if (!el || el.nodeType !== 1) return '';

    const testAttrs = ['data-testid', 'data-test', 'data-cy', 'data-qa'];
    for (const attr of testAttrs) {
      const v = el.getAttribute && el.getAttribute(attr);
      if (v) {
        const s = `[${attr}="${CSS.escape(v)}"]`;
        if (isUniqueIn(s, root)) return s;
      }
    }

    if (el.id) {
      const byId = '#' + CSS.escape(el.id);
      if (isUniqueIn(byId, root)) return byId;
    }

    const aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && aria.length < 60) {
      const s = `${el.tagName.toLowerCase()}[aria-label="${CSS.escape(aria)}"]`;
      if (isUniqueIn(s, root)) return s;
    }

    const nameAttr = el.getAttribute && el.getAttribute('name');
    if (nameAttr && nameAttr.length < 60) {
      const s = `${el.tagName.toLowerCase()}[name="${CSS.escape(nameAttr)}"]`;
      if (isUniqueIn(s, root)) return s;
    }

    const parts = [];
    let cur = el;
    let guard = 0;
    while (
      cur &&
      cur.nodeType === 1 &&
      cur !== root &&
      cur !== document.documentElement &&
      guard < 12
    ) {
      guard += 1;
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift('#' + CSS.escape(cur.id));
        const candidate = parts.join(' > ');
        if (isUniqueIn(candidate, root)) return candidate;
        break;
      }

      const parent = cur.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (sameTag.length > 1) {
          part += `:nth-of-type(${sameTag.indexOf(cur) + 1})`;
        }
      }

      parts.unshift(part);
      const candidate = parts.join(' > ');
      if (isUniqueIn(candidate, root)) return candidate;
      cur = parent;
    }
    return parts.join(' > ');
  }

  function buildXPath(el) {
    if (!el || el.nodeType !== 1 || (el.getRootNode && el.getRootNode() !== document)) {
      return '';
    }
    if (el.id) return `//*[@id="${el.id.replace(/"/g, '')}"]`;
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      depth += 1;
      let idx = 1;
      let sib = cur.previousElementSibling;
      while (sib) {
        if (sib.tagName === cur.tagName) idx += 1;
        sib = sib.previousElementSibling;
      }
      parts.unshift(`${cur.tagName.toLowerCase()}[${idx}]`);
      if (cur.parentElement && cur.parentElement.id) {
        parts.unshift(`*[@id="${cur.parentElement.id.replace(/"/g, '')}"]`);
        return '//' + parts.join('/');
      }
      cur = cur.parentElement;
    }
    return '/' + parts.join('/');
  }

  function buildQuickPreview(el) {
    const inShadow = Boolean(el.getRootNode && el.getRootNode() instanceof ShadowRoot);
    let score = 55;
    if (el.getAttribute && (el.getAttribute('data-testid') || el.getAttribute('data-test'))) {
      score = 96;
    } else if (el.id) {
      score = 90;
    } else if (el.getAttribute && el.getAttribute('aria-label')) {
      score = 84;
    } else if (el.getAttribute && el.getAttribute('name')) {
      score = 80;
    } else if (getElementText(el)) {
      score = 76;
    }
    if (inShadow) score -= 2;
    return { inShadow, stability: score };
  }

  function buildSmartTarget(el, customIntervalMs = 50) {
    const chain = [];
    let cur = el;
    let inShadow = false;
    while (cur) {
      const root = cur.getRootNode ? cur.getRootNode() : document;
      if (root instanceof ShadowRoot) {
        inShadow = true;
        chain.unshift(buildSingleRootSelector(cur, root));
        cur = root.host;
      } else {
        chain.unshift(buildSingleRootSelector(cur, document));
        break;
      }
    }

    const selector = chain.filter(Boolean).join(' >>> ');
    const fallbacks = [];

    const testAttrs = ['data-testid', 'data-test', 'data-cy', 'data-qa'];
    for (const attr of testAttrs) {
      const v = el.getAttribute && el.getAttribute(attr);
      if (v) {
        const s = `[${attr}="${CSS.escape(v)}"]`;
        if (s !== selector) fallbacks.push({ kind: 'testid', value: s });
        break;
      }
    }

    if (el.id) {
      const s = '#' + CSS.escape(el.id);
      if (s !== selector) fallbacks.push({ kind: 'id', value: s });
    }

    const aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && aria.length < 60) {
      const s = `${el.tagName.toLowerCase()}[aria-label="${CSS.escape(aria)}"]`;
      if (s !== selector) fallbacks.push({ kind: 'aria', value: s });
    }

    const nameAttr = el.getAttribute && el.getAttribute('name');
    if (nameAttr && nameAttr.length < 60) {
      const s = `${el.tagName.toLowerCase()}[name="${CSS.escape(nameAttr)}"]`;
      if (s !== selector) fallbacks.push({ kind: 'attr', value: s });
    }

    const rawText = getElementText(el);
    if (rawText && rawText.length >= 2 && rawText.length <= 36) {
      fallbacks.push({
        kind: 'text',
        value: `${el.tagName.toLowerCase()}::${rawText}`,
      });
    }

    const xpath = buildXPath(el);
    if (xpath && !inShadow) {
      fallbacks.push({ kind: 'xpath', value: xpath });
    }

    const label =
      rawText.slice(0, 26) ||
      (el.getAttribute && el.getAttribute('name')) ||
      el.tagName.toLowerCase();

    return S.normalizeTarget({
      id: 't_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      label,
      selector,
      fallbacks,
      inShadow,
      intervalMs: customIntervalMs,
      useCustomInterval: false,
      enabled: true,
      condition: 'visible',
      onMissing: 'default',
      stability: S.computeStabilityScore({ selector, fallbacks, inShadow }),
      healCount: 0,
    });
  }

  function recordClickTelemetry() {
    const now = performance.now();
    totalClicks += 1;
    clickTimestamps.push(now);
    while (clickTimestamps.length && now - clickTimestamps[0] > 3000) {
      clickTimestamps.shift();
    }
  }

  // --- Click Execution ---
  function performClick(el, profile, forceVisibility = false, target = null, countTelemetry = true) {
    if (!el || !el.isConnected) return false;
    const rect = forceVisibility ? el.getBoundingClientRect() : getVisibleRectFast(el);
    if (!rect || rect.width <= 0 || rect.height <= 0) return false;

    const effectiveButton =
      target && target.button && target.button !== 'default'
        ? target.button
        : profile.button || 'left';

    let offsetX = 0;
    let offsetY = 0;
    if (profile.humanOffset && profile.jitterMs > 0 && countTelemetry) {
      offsetX = (Math.random() * 2 - 1) * Math.min(8, rect.width * 0.16);
      offsetY = (Math.random() * 2 - 1) * Math.min(6, rect.height * 0.16);
    }

    const rawX = Math.round(rect.left + rect.width / 2 + offsetX);
    const rawY = Math.round(rect.top + rect.height / 2 + offsetY);

    const x = rawX;
    const y = rawY;
    const screenX = Math.round((window.screenX || 0) + x);
    const screenY = Math.round((window.screenY || 0) + y);
    const { button: btnCode, buttons: pressedButtons } = S.mouseButtonState(effectiveButton);

    const common = {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      screenX,
      screenY,
      clientX: x,
      clientY: y,
      button: btnCode,
      buttons: 0,
    };

    const dispatchPress = (detail = 1) => {
      const pointerBase = {
        ...common,
        detail,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      };
      const downInit = { ...pointerBase, buttons: pressedButtons, pressure: 0.5 };
      const upInit = { ...pointerBase, buttons: 0, pressure: 0 };

      // Match the pressed-button state exposed by real mouse events.
      el.dispatchEvent(new PointerEvent('pointerdown', downInit));
      el.dispatchEvent(new MouseEvent('mousedown', downInit));
      el.dispatchEvent(new PointerEvent('pointerup', upInit));
      el.dispatchEvent(new MouseEvent('mouseup', upInit));
    };

    try {
      if (effectiveButton === 'double') {
        // Keep the event sequence consistent: two presses, two clicks, then dblclick.
        for (let clickIndex = 1; clickIndex <= 2; clickIndex += 1) {
          dispatchPress(clickIndex);
          el.dispatchEvent(new MouseEvent('click', { ...common, detail: clickIndex }));
        }
        el.dispatchEvent(new MouseEvent('dblclick', { ...common, detail: 2 }));
      } else {
        dispatchPress();
        if (effectiveButton === 'right') {
          el.dispatchEvent(new MouseEvent('contextmenu', common));
        } else if (effectiveButton === 'middle') {
          el.dispatchEvent(new MouseEvent('auxclick', { ...common, detail: 1 }));
        } else {
          el.dispatchEvent(new MouseEvent('click', { ...common, detail: 1 }));
        }
      }
    } catch (_) {
      return false;
    }

    if (profile.showRipple || !countTelemetry) {
      showRipple(x, y, countTelemetry ? '#10b981' : '#06b6d4', countTelemetry);
    }

    if (countTelemetry) {
      recordClickTelemetry();
    }
    return true;
  }

  // --- Telemetry & Metrics ---
  function getCps() {
    const now = performance.now();
    while (clickTimestamps.length && now - clickTimestamps[0] > 3000) {
      clickTimestamps.shift();
    }
    if (!clickTimestamps.length) return 0;
    const span = Math.max(0.4, (now - clickTimestamps[0]) / 1000);
    if (clickTimestamps.length === 1) {
      return running && !paused
        ? Math.min(100, 1000 / Math.max(10, activeProfile ? activeProfile.intervalMs : 50))
        : 0;
    }
    return clickTimestamps.length / span;
  }

  function getAvgDrift() {
    if (!driftSamples.length) return 0;
    const sum = driftSamples.reduce((a, b) => a + b, 0);
    return Math.round((sum / driftSamples.length) * 10) / 10;
  }

  function getElapsedSec() {
    const current = running && !paused ? performance.now() - startedAt : 0;
    return Math.floor((elapsedBeforePause + current) / 1000);
  }

  function recordDrift(expectedTs) {
    const drift = Math.min(50, Math.abs(performance.now() - expectedTs));
    driftSamples.push(drift);
    if (driftSamples.length > 20) driftSamples.shift();
  }

  function waitWhilePaused(curToken) {
    return new Promise((resolve) => {
      const check = () => {
        if (!running || token !== curToken) return resolve(false);
        if (!paused) return resolve(true);
        setTimeout(check, 70);
      };
      check();
    });
  }

  function sleepUntil(targetTime, curToken) {
    const wait = Math.max(0, targetTime - performance.now());
    return new Promise((resolve) => {
      setTimeout(async () => {
        if (!running || token !== curToken) return resolve(false);
        if (paused) {
          const resumed = await waitWhilePaused(curToken);
          return resolve(resumed);
        }
        recordDrift(targetTime);
        resolve(true);
      }, wait);
    });
  }

  function isInViewport(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const vw = window.innerWidth || document.documentElement.clientWidth;
    return r.bottom > 4 && r.right > 4 && r.top < vh - 4 && r.left < vw - 4;
  }

  function checkLimits(profile) {
    if (profile.maxClicks > 0 && totalClicks >= profile.maxClicks) {
      showToast(tr('toastMaxClicks', { n: S.formatNumber(profile.maxClicks) }));
      stopEngine(profile);
      return true;
    }
    if (profile.maxDurationSec > 0 && getElapsedSec() >= profile.maxDurationSec) {
      showToast(tr('toastMaxDuration', { s: profile.maxDurationSec }));
      stopEngine(profile);
      return true;
    }
    return false;
  }

  // --- Telemetry & Metrics ---
  function startSparkSampler() {
    stopSparkSampler();
    sparkTimer = setInterval(() => {
      if (!running) return;
      const val = paused || activeAction === 'countdown' ? 0 : Math.round(getCps() * 10) / 10;
      if (activeAction !== 'countdown') {
        sparkline.push(val);
        if (sparkline.length > 26) sparkline.shift();
      }
      updateHud();
    }, 450);
  }

  function stopSparkSampler() {
    if (sparkTimer) {
      clearInterval(sparkTimer);
      sparkTimer = null;
    }
  }

  function notifyState(state) {
    try {
      chrome.runtime.sendMessage({ type: 'AC_STATE', state, running, paused, recording, pickerActive });
    } catch (_) {}
  }

  async function persistHealStats(profileId, targetHeals) {
    if (!targetHeals || !Object.keys(targetHeals).length) return;
    try {
      const store = await chrome.storage.local.get(['acConfig']);
      const cfg = S.migrateConfig(store.acConfig);
      const prof = cfg.profiles.find((p) => p.id === profileId);
      if (!prof) return;
      prof.targets.forEach((t) => {
        if (targetHeals[t.id]) t.healCount = (t.healCount || 0) + targetHeals[t.id];
      });
      await chrome.storage.local.set({ acConfig: cfg });
    } catch (_) {}
  }

  // --- Countdown Overlay ---
  function hideCountdownOverlay() {
    if (countdownHost) {
      try { countdownHost.remove(); } catch (_) {}
      countdownHost = null;
    }
  }

  function showCountdownOverlay(secondsLeft) {
    if (!countdownHost || !countdownHost.isConnected) {
      countdownHost = document.createElement('div');
      countdownHost.setAttribute('data-ac-overlay', '1');
      countdownHost.style.cssText =
        'position:fixed;top:24px;left:50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;';
      const sr = countdownHost.attachShadow({ mode: 'open' });
      const st = document.createElement('style');
      st.textContent = `
        :host { all: initial; }
        .wrap {
          display: flex;
          align-items: center;
          gap: 13px;
          padding: 10px 18px 10px 12px;
          border-radius: 999px;
          background: rgba(11, 15, 23, 0.94);
          backdrop-filter: blur(18px) saturate(160%);
          -webkit-backdrop-filter: blur(18px) saturate(160%);
          border: 1px solid rgba(16, 185, 129, 0.58);
          box-shadow: 0 16px 40px rgba(0,0,0,0.52), 0 0 28px rgba(16,185,129,0.22);
          color: #f8fafc;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
          user-select: none;
        }
        .num {
          width: 34px;
          height: 34px;
          border-radius: 999px;
          background: linear-gradient(135deg, #10b981, #06b6d4);
          color: #031f16;
          font-size: 18px;
          font-weight: 900;
          font-variant-numeric: tabular-nums;
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 0 16px rgba(16,185,129,0.45);
        }
        .txt {
          display: flex;
          flex-direction: column;
          gap: 1px;
        }
        .title {
          font-size: 12.5px;
          font-weight: 700;
          color: #f8fafc;
        }
        .sub {
          font-size: 10.5px;
          color: #94a3b8;
        }
      `;
      const wrap = document.createElement('div');
      wrap.className = 'wrap';
      wrap.innerHTML =
        '<div class="num" data-num></div><div class="txt"><span class="title" data-cd-title></span><span class="sub" data-cd-sub></span></div>';
      sr.append(st, wrap);
      document.documentElement.appendChild(countdownHost);
    }
    const sr = countdownHost.shadowRoot;
    if (sr) {
      const numEl = sr.querySelector('[data-num]');
      const titleEl = sr.querySelector('[data-cd-title]');
      const subEl = sr.querySelector('[data-cd-sub]');
      if (numEl) numEl.textContent = String(secondsLeft);
      if (titleEl) titleEl.textContent = tr('countdownTitle');
      if (subEl) subEl.textContent = tr('countdownSub');
    }
  }

  // --- Safety Guards: ESC & Trusted Mouse Movement ---
  let lastTrustedPos = null;
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.isTrusted) {
        lastTrustedPos = { x: e.clientX, y: e.clientY };
      }
    },
    true
  );

  function detachSafetyGuards() {
    if (safetyTeardownFn) {
      try { safetyTeardownFn(); } catch (_) {}
      safetyTeardownFn = null;
    }
  }

  function attachSafetyGuards(profile, curToken) {
    detachSafetyGuards();
    let armed = false;
    let armAt = Infinity;
    let baseline = null;

    const onKey = (e) => {
      if (!running || token !== curToken) return;
      if (pickerActive || recording) return;
      if (profile.stopOnEsc !== false && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        showToast(tr('toastStopEsc'), '#f59e0b');
        stopEngine(profile);
      }
    };

    const onMove = (e) => {
      if (!running || token !== curToken || paused || !profile.stopOnMove) return;
      if (!e.isTrusted) return;
      if (!armed || performance.now() < armAt) {
        baseline = { x: e.clientX, y: e.clientY };
        return;
      }
      if (hudHost && (e.target === hudHost || hudHost.contains(e.target))) return;

      if (!baseline) {
        baseline = { x: e.clientX, y: e.clientY };
        const step = Math.hypot(e.movementX || 0, e.movementY || 0);
        if (step < 22) return;
      }

      const dist = Math.hypot(e.clientX - baseline.x, e.clientY - baseline.y);
      if (dist >= 22) {
        showToast(tr('toastStopMove'), '#f59e0b');
        stopEngine(profile);
      }
    };

    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointermove', onMove, true);

    safetyTeardownFn = () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointermove', onMove, true);
    };

    return {
      armMoveGuard() {
        baseline = lastTrustedPos ? { ...lastTrustedPos } : null;
        armAt = performance.now() + 450;
        armed = true;
      },
      resetMoveBaseline() {
        baseline = lastTrustedPos ? { ...lastTrustedPos } : null;
        armAt = performance.now() + 250;
      },
    };
  }

  let activeGuardHandle = null;

  function stopEngine(profile = activeProfile) {
    const wasRunning = running;
    running = false;
    paused = false;
    activeStepIndex = -1;
    activeAction = '';
    countdownLeft = 0;
    token += 1;
    activeGuardHandle = null;
    detachSafetyGuards();
    hideCountdownOverlay();
    stopSparkSampler();
    if (profile && Object.keys(sessionHeals).length) {
      const snapshot = { ...sessionHeals };
      sessionHeals = {};
      persistHealStats(profile.id, snapshot);
    }
    if (wasRunning && profile && profile.soundEnabled) playBeep(400, 0.09);
    notifyState('idle');
    updateHud();
  }

  function togglePause() {
    if (!running || activeAction === 'countdown') return buildStatus();
    if (paused) {
      paused = false;
      startedAt = performance.now();
      if (activeGuardHandle) activeGuardHandle.resetMoveBaseline();
      if (activeProfile && activeProfile.soundEnabled) playBeep(680, 0.06);
      notifyState('running');
      updateHud();
      showToast(tr('toastResumed'));
    } else {
      elapsedBeforePause += performance.now() - startedAt;
      paused = true;
      if (activeProfile && activeProfile.soundEnabled) playBeep(500, 0.06);
      notifyState('paused');
      updateHud();
      showToast(tr('toastPaused'), '#f59e0b');
    }
    return buildStatus();
  }

  async function loadProfile() {
    const store = await chrome.storage.local.get(['acConfig']);
    activeCfg = S.migrateConfig(store.acConfig);
    activeLang = I18N ? I18N.normLang(activeCfg.lang) : 'en';
    const { profile } = S.resolveActiveProfile(activeCfg, location.href);
    activeProfile = profile;
    return profile;
  }

  async function startEngine() {
    if (recording && stopRecordFn) await stopRecordFn(true);
    if (pickerActive && stopPickerFn) stopPickerFn(true);
    const profile = await loadProfile();
    const allTargets = profile.targets || [];
    const activeTargets = allTargets.filter((t) => t.enabled && t.selector);
    if (!activeTargets.length) {
      showToast(tr('toastNeedTarget'), '#ef4444');
      return { running: false, paused: false, error: 'no-targets', pageUrl: location.href };
    }

    token += 1;
    const curToken = token;
    running = true;
    paused = false;
    totalClicks = 0;
    completedCycles = 0;
    healTotal = 0;
    sessionHeals = {};
    activeStepIndex = -1;
    activeAction = '';
    countdownLeft = 0;
    elapsedBeforePause = 0;
    startedAt = performance.now();
    clickTimestamps = [];
    driftSamples = [];
    sparkline = [0];

    const guards = attachSafetyGuards(profile, curToken);
    activeGuardHandle = guards;

    if (profile.showHud) {
      hudVisible = true;
      ensureHud();
    }

    const countdownSec = S.clampNumber(profile.countdownSec, 0, 30, 0);
    if (countdownSec > 0) {
      activeAction = 'countdown';
      countdownLeft = countdownSec;
      showCountdownOverlay(countdownLeft);
      notifyState('running');
      updateHud();

      (async () => {
        for (let s = countdownSec; s >= 1; s--) {
          if (!running || token !== curToken) return;
          countdownLeft = s;
          showCountdownOverlay(s);
          updateHud();
          if (profile.soundEnabled) playBeep(520, 0.045);
          const ok = await sleepUntil(performance.now() + 1000, curToken);
          if (!ok || !running || token !== curToken) return;
        }
        hideCountdownOverlay();
        activeAction = '';
        countdownLeft = 0;
        runClickLoops(profile, allTargets, activeTargets, curToken, guards);
      })();

      return buildStatus();
    }


    runClickLoops(profile, allTargets, activeTargets, curToken, guards);
    return buildStatus();
  }

  function advanceNextTime(nextTime, delay) {
    const nowAfter = performance.now();
    let candidate = nextTime + delay;
    if (candidate < nowAfter - delay) {
      candidate = nowAfter + delay;
    } else if (candidate < nowAfter + 2) {
      candidate = nowAfter + Math.min(delay, 4);
    }
    return candidate;
  }

  function runClickLoops(profile, allTargets, activeTargets, curToken, guards) {
    if (!running || token !== curToken) return;
    startedAt = performance.now();
    elapsedBeforePause = 0;
    activeStepIndex = allTargets.findIndex((x) => x.id === activeTargets[0].id);
    if (profile.soundEnabled) playBeep(760, 0.07);
    guards.armMoveGuard();
    startSparkSampler();
    notifyState('running');
    updateHud();

    if (profile.mode === 'parallel') {
      activeTargets.forEach(async (target) => {
        let nextTime = performance.now();
        while (running && token === curToken) {
          if (paused) {
            const resumed = await waitWhilePaused(curToken);
            if (!resumed) break;
            nextTime = performance.now();
          }
          if (checkLimits(profile)) break;
          const res = findElementSmart(target);
          if (res.el && getVisibleRectFast(res.el)) {
            if (res.healed) {
              healTotal += 1;
              sessionHeals[target.id] = (sessionHeals[target.id] || 0) + 1;
            }
            const clickOut = performClick(res.el, profile, false, target);
            if (clickOut && typeof clickOut.then === 'function') {
              await clickOut;
              if (!running || token !== curToken) break;
            }
          }
          const baseMs = target.useCustomInterval ? target.intervalMs : profile.intervalMs;
          const delay = S.sampleDelay(baseMs, target.fixedInterval ? 0 : profile.jitterMs, profile.jitterType);
          const wasPaused = paused;
          nextTime = advanceNextTime(nextTime, delay);
          const ok = await sleepUntil(nextTime, curToken);
          if (!ok) break;
          if (wasPaused) nextTime = performance.now();
        }
      });
    } else {
      (async () => {
        let nextTime = performance.now();
        while (running && token === curToken) {
          for (let i = 0; i < activeTargets.length; i++) {
            const target = activeTargets[i];
            if (!running || token !== curToken) break;
            if (paused) {
              const resumed = await waitWhilePaused(curToken);
              if (!resumed) break;
              nextTime = performance.now();
            }
            if (checkLimits(profile)) break;

            const fullIdx = allTargets.findIndex((x) => x.id === target.id);
            activeStepIndex = fullIdx >= 0 ? fullIdx : i;

            const res = findElementSmart(target);
            if (res.el && getVisibleRectFast(res.el)) {
              if (res.healed) {
                healTotal += 1;
                sessionHeals[target.id] = (sessionHeals[target.id] || 0) + 1;
              }
              const clickOut = performClick(res.el, profile, false, target);
              if (clickOut && typeof clickOut.then === 'function') {
                await clickOut;
                if (!running || token !== curToken) break;
              }
            }
            if (checkLimits(profile)) break;

            const isLastInCycle = i === activeTargets.length - 1;
            if (isLastInCycle) {
              completedCycles += 1;
              if (profile.maxCycles > 0 && completedCycles >= profile.maxCycles) {
                showToast(tr('toastMaxCycles', { n: profile.maxCycles }));
                stopEngine(profile);
                break;
              }
            }

            const baseMs = target.useCustomInterval ? target.intervalMs : profile.intervalMs;
            const delay = S.sampleDelay(baseMs, target.fixedInterval ? 0 : profile.jitterMs, profile.jitterType);
            nextTime = advanceNextTime(nextTime, delay);
            const ok = await sleepUntil(nextTime, curToken);
            if (!ok) break;
            if (paused) nextTime = performance.now();
          }
        }
        if (Object.keys(sessionHeals).length) {
          const snapshot = { ...sessionHeals };
          sessionHeals = {};
          persistHealStats(profile.id, snapshot);
        }
      })();
    }
  }

  // --- Draggable Shadow DOM Mini-HUD ---
  function ensureHud() {
    if (hudHost && hudHost.isConnected) {
      hudHost.style.display = hudVisible ? 'block' : 'none';
      return;
    }

    hudHost = document.createElement('div');
    hudHost.id = HUD_ID;
    hudHost.style.cssText = `position:fixed;right:${hudPos.right}px;bottom:${hudPos.bottom}px;z-index:2147483647;display:${hudVisible ? 'block' : 'none'};`;
    hudShadow = hudHost.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; }
      .pill {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 7px 9px 7px 13px;
        border-radius: 999px;
        background: rgba(10, 14, 22, 0.90);
        backdrop-filter: blur(20px) saturate(165%);
        -webkit-backdrop-filter: blur(20px) saturate(165%);
        border: 1px solid rgba(16, 185, 129, 0.42);
        box-shadow: 0 14px 36px rgba(0,0,0,0.5), 0 0 24px rgba(16,185,129,0.14), inset 0 1px 0 rgba(255,255,255,0.09);
        color: #f1f5f9;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        font-size: 12px;
        user-select: none;
        cursor: grab;
        transition: border-color 200ms ease, box-shadow 200ms ease;
      }
      .pill:active { cursor: grabbing; }
      .pill.countdown {
        border-color: rgba(6, 182, 212, 0.55);
        box-shadow: 0 14px 36px rgba(0,0,0,0.5), 0 0 24px rgba(6,182,212,0.18), inset 0 1px 0 rgba(255,255,255,0.09);
      }
      .pill.paused {
        border-color: rgba(245, 158, 11, 0.48);
        box-shadow: 0 14px 36px rgba(0,0,0,0.5), 0 0 22px rgba(245,158,11,0.14), inset 0 1px 0 rgba(255,255,255,0.09);
      }
      .pill.idle {
        border-color: rgba(255,255,255,0.14);
        box-shadow: 0 12px 34px rgba(0,0,0,0.44), inset 0 1px 0 rgba(255,255,255,0.06);
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: #10b981;
        box-shadow: 0 0 10px #10b981;
        flex-shrink: 0;
        animation: pulse 1.3s ease-in-out infinite;
      }
      .pill.countdown .dot {
        background: #06b6d4;
        box-shadow: 0 0 10px #06b6d4;
      }
      .pill.paused .dot {
        background: #f59e0b;
        box-shadow: 0 0 10px #f59e0b;
        animation: none;
      }
      .pill.idle .dot {
        background: #64748b;
        box-shadow: none;
        animation: none;
      }
      @keyframes pulse {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.25); opacity: 0.65; }
      }
      .state {
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.05em;
        color: #f8fafc;
        min-width: 38px;
      }
      .sep {
        width: 1px;
        height: 15px;
        background: rgba(255,255,255,0.12);
      }
      .metric {
        font-family: ui-monospace, SFMono-Regular, monospace;
        font-variant-numeric: tabular-nums;
        font-size: 12.5px;
        font-weight: 700;
        color: #f8fafc;
        white-space: nowrap;
      }
      .metric span {
        color: #94a3b8;
        font-weight: 500;
        font-size: 11px;
      }
      .quota {
        font-size: 10.5px;
        font-weight: 600;
        color: #38bdf8;
        background: rgba(6, 182, 212, 0.14);
        border: 1px solid rgba(6, 182, 212, 0.3);
        padding: 2px 7px;
        border-radius: 999px;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .quota[hidden] { display: none; }
      .actions {
        display: flex;
        align-items: center;
        gap: 4px;
        margin-left: 2px;
      }
      .btn {
        width: 26px;
        height: 26px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,0.1);
        background: rgba(255,255,255,0.07);
        color: #e2e8f0;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
        transition: background 140ms ease, color 140ms ease, border-color 140ms ease;
      }
      .btn:hover { background: rgba(255,255,255,0.16); color: #fff; }
      .btn.stop:hover { background: rgba(239,68,68,0.28); border-color: rgba(239,68,68,0.5); color: #fecaca; }
      .btn.hide {
        width: 23px;
        height: 23px;
        margin-left: 1px;
        color: #fca5a5;
        border-color: rgba(239,68,68,0.38);
        background: rgba(239,68,68,0.12);
        font: 800 17px/1 system-ui, sans-serif;
      }
      .btn.hide:hover {
        color: #fff;
        background: rgba(239,68,68,0.72);
        border-color: rgba(248,113,113,0.85);
      }
      .btn.start { background: rgba(16,185,129,0.22); border-color: rgba(16,185,129,0.5); color: #6ee7b7; }
    `;

    const pill = document.createElement('div');
    pill.className = 'pill idle';
    pill.innerHTML = `
      <span class="dot"></span>
      <span class="state">STOP</span>
      <span class="sep"></span>
      <span class="metric" data-cps>0.0 <span>/s</span></span>
      <span class="sep"></span>
      <span class="metric" data-clicks>0</span>
      <span class="quota" data-quota hidden></span>
      <div class="actions">
        <button class="btn" data-pause></button>
        <button class="btn stop" data-stop>
          <svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
        </button>
        <button class="btn" data-pick title="${tr('hudPickTitle')}">
          <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2">
            <circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>
          </svg>
        </button>
        <button class="btn hide" data-hide title="${tr('hudHideTitle')}" aria-label="${tr('hudHideTitle')}">×</button>
      </div>
    `;

    hudShadow.append(style, pill);
    document.documentElement.appendChild(hudHost);

    hudRefs = {
      pill,
      state: pill.querySelector('.state'),
      cps: pill.querySelector('[data-cps]'),
      clicks: pill.querySelector('[data-clicks]'),
      quota: pill.querySelector('[data-quota]'),
      pauseBtn: pill.querySelector('[data-pause]'),
      stopBtn: pill.querySelector('[data-stop]'),
      pickBtn: pill.querySelector('[data-pick]'),
      hideBtn: pill.querySelector('[data-hide]'),
    };

    hudRefs.pauseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!running) startEngine();
      else togglePause();
    });

    hudRefs.stopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (running) stopEngine();
      else {
        hudVisible = false;
        updateHud();
      }
    });

    hudRefs.pickBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      startPicker();
    });

    hudRefs.hideBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hudVisible = false;
      updateHud();
    });

    let dragging = false;
    let dragPointerId = null;
    let startX = 0;
    let startY = 0;
    let origRight = hudPos.right;
    let origBottom = hudPos.bottom;
    pill.style.touchAction = 'none';

    pill.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target.closest && e.target.closest('button'))) return;
      dragging = true;
      dragPointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      const r = hudHost.getBoundingClientRect();
      origRight = window.innerWidth - r.right;
      origBottom = window.innerHeight - r.bottom;
      try {
        pill.setPointerCapture(e.pointerId);
      } catch (_) {}
      e.preventDefault();
    });

    pill.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== dragPointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const r = hudHost.getBoundingClientRect();
      const maxRight = Math.max(8, window.innerWidth - r.width - 8);
      const maxBottom = Math.max(8, window.innerHeight - r.height - 8);
      hudPos.right = Math.max(8, Math.min(maxRight, origRight - dx));
      hudPos.bottom = Math.max(8, Math.min(maxBottom, origBottom - dy));
      hudHost.style.right = hudPos.right + 'px';
      hudHost.style.bottom = hudPos.bottom + 'px';
    });

    const finishHudDrag = (e) => {
      if (!dragging || (e && e.pointerId !== dragPointerId)) return;
      dragging = false;
      dragPointerId = null;
    };
    pill.addEventListener('pointerup', finishHudDrag);
    pill.addEventListener('pointercancel', finishHudDrag);

    updateHud();
  }

  function updateHud() {
    if (!hudHost || !hudRefs) return;
    hudHost.style.display = hudVisible ? 'block' : 'none';
    if (!hudVisible) return;

    hudRefs.pauseBtn.title = tr('hudPauseTitle');
    hudRefs.stopBtn.title = tr('hudStopTitle');
    hudRefs.pickBtn.title = tr('hudPickTitle');

    const pill = hudRefs.pill;
    const isCountdown = running && activeAction === 'countdown';
    pill.classList.toggle('countdown', isCountdown);
    pill.classList.toggle('running', running && !paused && !isCountdown);
    pill.classList.toggle('paused', running && paused);
    pill.classList.toggle('idle', !running);
    hudRefs.pauseBtn.style.display = isCountdown ? 'none' : 'flex';

    if (isCountdown) {
      hudRefs.state.textContent = tr('hudCountdown', { s: countdownLeft });
    } else if (running && !paused) {
      hudRefs.state.textContent = tr('hudRun');
      hudRefs.pauseBtn.classList.remove('start');
      hudRefs.pauseBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
    } else if (running && paused) {
      hudRefs.state.textContent = tr('hudPause');
      hudRefs.pauseBtn.classList.add('start');
      hudRefs.pauseBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><path d="M7 5l12 7-12 7V5z"/></svg>';
    } else {
      hudRefs.state.textContent = tr('hudStop');
      hudRefs.pauseBtn.classList.add('start');
      hudRefs.pauseBtn.innerHTML =
        '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><path d="M7 5l12 7-12 7V5z"/></svg>';
    }

    hudRefs.cps.innerHTML = `${isCountdown ? '0.0' : getCps().toFixed(1)} <span>/s</span>`;
    const prof = activeProfile;
    if (prof && prof.maxClicks > 0) {
      hudRefs.clicks.innerHTML = `${S.formatNumber(totalClicks)} <span>/ ${S.formatNumber(prof.maxClicks)}</span>`;
    } else {
      hudRefs.clicks.textContent = S.formatNumber(totalClicks);
    }

    let quotaText = '';
    if (running && !isCountdown && prof) {
      if (prof.maxDurationSec > 0) {
        const rem = Math.max(0, prof.maxDurationSec - getElapsedSec());
        quotaText = tr('hudQuotaSec', { s: rem });
      } else if (prof.maxCycles > 0 && prof.mode !== 'parallel') {
        quotaText = tr('hudQuotaRound', {
          cur: Math.min(prof.maxCycles, completedCycles + 1),
          max: prof.maxCycles,
        });
      }
    }
    hudRefs.quota.hidden = !quotaText;
    if (quotaText) hudRefs.quota.textContent = quotaText;
  }

  // --- Helper: serialize storage mutations during rapid multi-target picking ---
  let storageQueue = Promise.resolve();
  function enqueueStorage(task) {
    storageQueue = storageQueue.then(task, task);
    return storageQueue;
  }

  // --- Continuous Multi-Target Shadow-Piercing Element Picker ---
  function startPicker(options = {}) {
    if (pickerActive) return buildStatus();
    if (recording && stopRecordFn) stopRecordFn(true);
    if (running) stopEngine();
    pickerActive = true;

    const replaceId = options && options.replaceTargetId ? String(options.replaceTargetId) : '';
    const replaceLabel = options && options.replaceLabel ? String(options.replaceLabel) : '';
    const isReplaceMode = Boolean(replaceId);
    const showHudOnFinish = options.showHudOnFinish !== false;

    const sessionTargets = []; // [{ id, label, el, pin }]
    let moveRaf = 0;
    let pinRaf = 0;
    let pendingEvent = null;

    const hoverBox = document.createElement('div');
    hoverBox.setAttribute('data-ac-overlay', '1');
    hoverBox.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483644;border:2px solid #10b981;background:rgba(16,185,129,0.14);border-radius:8px;box-shadow:0 0 0 1px rgba(6,182,212,0.4),0 0 18px rgba(16,185,129,0.28);transition:left 45ms ease-out,top 45ms ease-out,width 45ms ease-out,height 45ms ease-out;display:none;';
    document.documentElement.appendChild(hoverBox);

    const tip = document.createElement('div');
    tip.setAttribute('data-ac-overlay', '1');
    tip.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483645;padding:4px 9px;border-radius:7px;background:rgba(11,15,23,0.94);color:#f1f5f9;border:1px solid rgba(16,185,129,0.5);font:600 11px/1.25 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;white-space:nowrap;box-shadow:0 8px 20px rgba(0,0,0,0.4);display:none;';
    document.documentElement.appendChild(tip);

    // Floating Shadow DOM toolbar
    const pickerHost = document.createElement('div');
    pickerHost.setAttribute('data-ac-overlay', '1');
    pickerHost.style.cssText =
      'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;';
    const pickerShadow = pickerHost.attachShadow({ mode: 'open' });

    const pStyle = document.createElement('style');
    pStyle.textContent = `
      :host { all: initial; }
      .bar {
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 7px 9px 7px 14px;
        border-radius: 999px;
        background: rgba(11, 15, 23, 0.94);
        backdrop-filter: blur(16px) saturate(150%);
        -webkit-backdrop-filter: blur(16px) saturate(150%);
        color: #f8fafc;
        border: 1px solid rgba(16, 185, 129, 0.62);
        font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5), 0 0 22px rgba(16, 185, 129, 0.16);
        user-select: none;
        white-space: nowrap;
      }
      .dot {
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: #06b6d4;
        box-shadow: 0 0 10px #06b6d4;
        flex-shrink: 0;
      }
      .hint {
        color: #94a3b8;
        font-weight: 500;
        font-size: 11px;
      }
      .btn {
        border-radius: 999px;
        font: 600 11px/1 system-ui, sans-serif;
        padding: 6px 10px;
        cursor: pointer;
        border: 1px solid rgba(255,255,255,0.16);
        background: rgba(255,255,255,0.08);
        color: #e2e8f0;
        transition: background 120ms ease, filter 120ms ease, opacity 120ms ease;
      }
      .btn:hover:not(:disabled) { background: rgba(255,255,255,0.17); color: #fff; }
      .btn:disabled { opacity: 0.4; cursor: default; }
      .btn-done {
        border: none;
        background: linear-gradient(135deg, #10b981, #059669);
        color: #032016;
        font-weight: 800;
        padding: 6px 13px;
      }
      .btn-done:hover { filter: brightness(1.08); background: linear-gradient(135deg, #10b981, #059669); color: #032016; }
      .btn-cancel:hover { background: rgba(239,68,68,0.22); border-color: rgba(239,68,68,0.5); color: #fecaca; }
      .safe-mode {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 5px 7px;
        border: 1px solid rgba(16,185,129,0.28);
        border-radius: 999px;
        background: rgba(16,185,129,0.08);
        color: #a7f3d0;
        font: 600 10.5px/1 system-ui, sans-serif;
        cursor: pointer;
        user-select: none;
      }
      .safe-mode input {
        width: 12px;
        height: 12px;
        margin: 0;
        accent-color: #10b981;
      }
      .safe-mode.active {
        background: rgba(16,185,129,0.2);
        border-color: rgba(52,211,153,0.68);
        color: #d1fae5;
      }
    `;

    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.style.cursor = 'grab';
    bar.style.touchAction = 'none';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const statusLabel = document.createElement('span');
    statusLabel.textContent = isReplaceMode
      ? tr('pickerReplaceBanner', {
          label: replaceLabel.slice(0, 20) || tr('pickerReplaceDefault'),
        })
      : tr('pickerInitial');
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = isReplaceMode ? tr('pickerReplaceHint') : tr('pickerScrollHint');
    const safeModeLabel = document.createElement('label');
    safeModeLabel.className = 'safe-mode';
    safeModeLabel.title = tr('pickerShieldTitle');
    const safeModeToggle = document.createElement('input');
    safeModeToggle.type = 'checkbox';
    safeModeToggle.checked = false;
    safeModeToggle.setAttribute('aria-label', tr('pickerShieldLabel'));
    const safeModeText = document.createElement('span');
    safeModeText.textContent = tr('pickerShieldLabel');
    safeModeLabel.append(safeModeToggle, safeModeText);

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn';
    undoBtn.textContent = tr('pickerUndo');
    undoBtn.disabled = true;
    undoBtn.hidden = isReplaceMode;
    undoBtn.title = tr('pickerUndoTitle');
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn btn-done';
    doneBtn.textContent = tr('pickerDone');
    doneBtn.hidden = isReplaceMode;
    doneBtn.title = tr('pickerDoneTitle');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-cancel';
    cancelBtn.textContent = tr('pickerCancel');
    cancelBtn.title = isReplaceMode
      ? tr('pickerCancelReplaceTitle')
      : tr('pickerCancelTitle');

    bar.append(dot, statusLabel, hint, safeModeLabel, undoBtn, doneBtn, cancelBtn);
    pickerShadow.append(pStyle, bar);
    document.documentElement.appendChild(pickerHost);

    let safeModeActive = false;
    let safeOverlayHost = null;

    const setPickerSafeMode = (enabled) => {
      safeModeActive = Boolean(enabled);
      safeModeLabel.classList.toggle('active', safeModeActive);

      if (!safeModeActive) {
        if (safeOverlayHost) safeOverlayHost.remove();
        safeOverlayHost = null;
        return;
      }

      if (safeOverlayHost && safeOverlayHost.isConnected) return;

      safeOverlayHost = document.createElement('div');
      safeOverlayHost.setAttribute('data-ac-overlay', '1');
      safeOverlayHost.setAttribute('aria-hidden', 'true');
      safeOverlayHost.style.cssText =
        'all:initial;position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483643;pointer-events:auto;display:block;';
      const shieldShadow = safeOverlayHost.attachShadow({ mode: 'closed' });
      const shieldStyle = document.createElement('style');
      shieldStyle.textContent = `
        :host { all: initial; position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: auto; }
        .veil {
          position: fixed; inset: 0; width: 100%; height: 100%;
          box-sizing: border-box;
          border: 2px solid rgba(16,185,129,0.62);
          background: rgba(16,185,129,0.12);
          box-shadow: inset 0 0 0 2px rgba(16,185,129,0.12);
          cursor: crosshair;
          pointer-events: auto;
          user-select: none;
          -webkit-user-select: none;
        }
      `;
      const veil = document.createElement('div');
      veil.className = 'veil';
      shieldShadow.append(shieldStyle, veil);
      document.documentElement.appendChild(safeOverlayHost);
    };

    safeModeToggle.addEventListener('change', () => {
      setPickerSafeMode(safeModeToggle.checked);
    });

    const isFromPickerBar = (e) => {
      const path = e.composedPath ? e.composedPath() : [e.target];
      return path.some((n) => n === pickerHost);
    };

    // Drag the selection toolbar by its empty area without stealing button clicks.
    let toolbarDragging = false;
    let toolbarPointerId = null;
    let toolbarStartX = 0;
    let toolbarStartY = 0;
    let toolbarStartLeft = 0;
    let toolbarStartTop = 0;
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target.closest && e.target.closest('button, input, label, .safe-mode'))) return;
      const rect = pickerHost.getBoundingClientRect();
      toolbarDragging = true;
      toolbarPointerId = e.pointerId;
      toolbarStartX = e.clientX;
      toolbarStartY = e.clientY;
      toolbarStartLeft = rect.left;
      toolbarStartTop = rect.top;
      pickerHost.style.left = rect.left + 'px';
      pickerHost.style.top = rect.top + 'px';
      pickerHost.style.transform = 'none';
      bar.style.cursor = 'grabbing';
      try { bar.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
      e.stopPropagation();
    });
    bar.addEventListener('pointermove', (e) => {
      if (!toolbarDragging || e.pointerId !== toolbarPointerId) return;
      const rect = pickerHost.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      const left = Math.max(8, Math.min(maxLeft, toolbarStartLeft + e.clientX - toolbarStartX));
      const top = Math.max(8, Math.min(maxTop, toolbarStartTop + e.clientY - toolbarStartY));
      pickerHost.style.left = left + 'px';
      pickerHost.style.top = top + 'px';
      e.preventDefault();
      e.stopPropagation();
    });
    const finishToolbarDrag = (e) => {
      if (!toolbarDragging || (e && e.pointerId !== toolbarPointerId)) return;
      toolbarDragging = false;
      toolbarPointerId = null;
      bar.style.cursor = 'grab';
    };
    bar.addEventListener('pointerup', finishToolbarDrag);
    bar.addEventListener('pointercancel', finishToolbarDrag);

    const refreshBar = () => {
      if (isReplaceMode) return;
      const n = sessionTargets.length;
      if (n === 0) {
        statusLabel.textContent = tr('pickerInitial');
        hint.textContent = tr('pickerScrollHint');
        doneBtn.textContent = tr('pickerDone');
      } else {
        statusLabel.textContent = trp(n, 'pickerAddedOne', 'pickerAddedFew', 'pickerAddedMany');
        hint.textContent = tr('pickerKeepGoing');
        doneBtn.textContent = tr('pickerDoneCount', { n });
      }
      undoBtn.disabled = n === 0;
    };

    const createPin = (el, indexNum) => {
      const pin = document.createElement('div');
      pin.setAttribute('data-ac-overlay', '1');
      pin.textContent = String(indexNum);
      pin.style.cssText = [
        'position:fixed',
        'min-width:20px',
        'height:20px',
        'padding:0 5px',
        'border-radius:999px',
        'background:linear-gradient(135deg,#10b981,#06b6d4)',
        'color:#041f16',
        'font:800 11px/20px -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif',
        'text-align:center',
        'pointer-events:none',
        'z-index:2147483645',
        'box-shadow:0 3px 12px rgba(0,0,0,0.45),0 0 0 2px #07090e',
        'transform:translate(-50%,-50%)',
      ].join(';');
      document.documentElement.appendChild(pin);
      positionPin(pin, el, 0);
      return pin;
    };

    const positionPin = (pin, el, stackOffset) => {
      if (!el || !el.isConnected) {
        pin.style.display = 'none';
        return;
      }
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || document.documentElement.clientHeight;
      const vw = window.innerWidth || document.documentElement.clientWidth;
      if (r.width <= 0 || r.height <= 0 || r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw) {
        pin.style.display = 'none';
        return;
      }
      pin.style.display = 'block';
      pin.style.left = Math.min(vw - 12, Math.max(12, r.right - stackOffset * 16)) + 'px';
      pin.style.top = Math.min(vh - 12, Math.max(12, r.top)) + 'px';
    };

    const repositionAllPins = () => {
      pinRaf = 0;
      const counts = new Map();
      for (const item of sessionTargets) {
        const seen = counts.get(item.el) || 0;
        positionPin(item.pin, item.el, seen);
        counts.set(item.el, seen + 1);
      }
    };

    const onScrollOrResize = () => {
      if (!pinRaf) pinRaf = requestAnimationFrame(repositionAllPins);
      if (pendingEvent && !moveRaf) moveRaf = requestAnimationFrame(updateHover);
    };

    const getRealTarget = (e) => {
      const path = e.composedPath ? e.composedPath() : [e.target];

      // The shield is the actual event target in Safe mode. Temporarily hide it
      // to inspect the page element underneath without activating that element.
      if (safeModeActive && safeOverlayHost && path.some((node) => node === safeOverlayHost)) {
        const previousDisplay = safeOverlayHost.style.display;
        safeOverlayHost.style.display = 'none';
        let underlying = null;
        try {
          underlying = document.elementFromPoint(e.clientX, e.clientY);
        } finally {
          safeOverlayHost.style.display = previousDisplay || 'block';
        }
        return underlying
          ? promoteInteractiveTarget(underlying, Boolean(e.altKey))
          : null;
      }

      for (const node of path) {
        if (node && node.nodeType === 1 && !isOwnOverlay(node)) {
          return promoteInteractiveTarget(node, Boolean(e.altKey));
        }
      }
      return e.target && e.target.nodeType === 1
        ? promoteInteractiveTarget(e.target, Boolean(e.altKey))
        : null;
    };

    const blockEvent = (e) => {
      if (isFromPickerBar(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    };

    const updateHover = () => {
      moveRaf = 0;
      if (!pickerActive || !pendingEvent) return;
      if (isFromPickerBar(pendingEvent)) {
        hoverBox.style.display = 'none';
        tip.style.display = 'none';
        return;
      }
      const target = getRealTarget(pendingEvent);
      if (!target || target === document.documentElement || target === document.body) {
        hoverBox.style.display = 'none';
        tip.style.display = 'none';
        return;
      }
      try {
        const r = target.getBoundingClientRect();
        hoverBox.style.display = 'block';
        hoverBox.style.left = r.left + 'px';
        hoverBox.style.top = r.top + 'px';
        hoverBox.style.width = r.width + 'px';
        hoverBox.style.height = r.height + 'px';

        const preview = buildQuickPreview(target);
        const text = getElementText(target).slice(0, 22);
        const nameHint = text ? `„${text}“` : `<${target.tagName.toLowerCase()}>`;
        const shadowTag = preview.inShadow ? ' · Shadow' : '';
        tip.style.display = 'block';
        tip.textContent = `+ ${nameHint} · ${preview.stability}%${shadowTag}`;
        const tipTop = r.top > 40 ? r.top - 36 : r.bottom + 10;
        tip.style.left = Math.max(8, Math.min(window.innerWidth - 230, r.left)) + 'px';
        tip.style.top = Math.max(8, Math.min(window.innerHeight - 30, tipTop)) + 'px';
      } catch (_) {}
    };

    const onMove = (e) => {
      pendingEvent = e;
      if (!moveRaf) {
        moveRaf = requestAnimationFrame(updateHover);
      }
    };

    const onClick = (e) => {
      if (isFromPickerBar(e)) return;
      blockEvent(e);
      const target = getRealTarget(e);
      if (!target || target === document.documentElement || target === document.body) {
        showToast(tr('toastClickDirectly'), '#f59e0b');
        return;
      }

      try {
        const smartTarget = buildSmartTarget(target, 100);

        if (isReplaceMode) {
          cleanup(true);
          showRipple(e.clientX, e.clientY, '#06b6d4');
          enqueueStorage(async () => {
            const store = await chrome.storage.local.get(['acConfig']);
            const cfg = S.migrateConfig(store.acConfig);
            const { profile } = S.resolveActiveProfile(cfg, location.href);
            const existing = profile.targets.find((x) => x.id === replaceId);
            if (existing) {
              existing.label = smartTarget.label;
              existing.selector = smartTarget.selector;
              existing.fallbacks = smartTarget.fallbacks;
              existing.inShadow = smartTarget.inShadow;
              existing.stability = smartTarget.stability;
              existing.healCount = 0;
            }
            await chrome.storage.local.set({ acConfig: cfg });
          });
          if (showHudOnFinish) {
            enqueueStorage(async () => {
              hudVisible = true;
              ensureHud();
              updateHud();
            });
          }
          showToast(
            tr('toastReplaced', { label: smartTarget.label, stability: smartTarget.stability }),
            '#06b6d4'
          );
          return;
        }

        const entryNum = sessionTargets.length + 1;
        const pin = createPin(target, entryNum);
        sessionTargets.push({ id: smartTarget.id, label: smartTarget.label, el: target, pin });
        repositionAllPins();
        refreshBar();
        showRipple(e.clientX, e.clientY, '#10b981');
        showToast(`+${entryNum} ${smartTarget.label} (${smartTarget.stability}%)`);

        enqueueStorage(async () => {
          const store = await chrome.storage.local.get(['acConfig']);
          const cfg = S.migrateConfig(store.acConfig);
          const { profile } = S.resolveActiveProfile(cfg, location.href);
          smartTarget.intervalMs = profile.intervalMs || 100;
          profile.targets.push(smartTarget);
          await chrome.storage.local.set({ acConfig: cfg });
        });
      } catch (_) {
        showToast(tr('toastAddError'), '#ef4444');
      }
    };

    const undoLast = () => {
      if (!sessionTargets.length) return;
      const last = sessionTargets.pop();
      last.pin.remove();
      repositionAllPins();
      refreshBar();
      showToast(tr('toastRemovedLabel', { label: last.label }), '#f59e0b');
      enqueueStorage(async () => {
        const store = await chrome.storage.local.get(['acConfig']);
        const cfg = S.migrateConfig(store.acConfig);
        const { profile } = S.resolveActiveProfile(cfg, location.href);
        profile.targets = profile.targets.filter((t) => t.id !== last.id);
        await chrome.storage.local.set({ acConfig: cfg });
      });
    };

    const onKey = (e) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault();
        cleanup(true, true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undoLast();
      }
    };

    function cleanup(keepAdded = true, showMiniHud = false) {
      if (!pickerActive) return buildStatus();
      pickerActive = false;
      stopPickerFn = null;
      if (moveRaf) cancelAnimationFrame(moveRaf);
      if (pinRaf) cancelAnimationFrame(pinRaf);
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mousedown', blockEvent, true);
      window.removeEventListener('pointerdown', blockEvent, true);
      window.removeEventListener('mouseup', blockEvent, true);
      window.removeEventListener('pointerup', blockEvent, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      hoverBox.remove();
      tip.remove();
      pickerHost.remove();

      const addedIds = sessionTargets.map((s) => s.id);
      sessionTargets.forEach((s) => s.pin.remove());

      if (!keepAdded && addedIds.length) {
        const removeSet = new Set(addedIds);
        enqueueStorage(async () => {
          const store = await chrome.storage.local.get(['acConfig']);
          const cfg = S.migrateConfig(store.acConfig);
          const { profile } = S.resolveActiveProfile(cfg, location.href);
          profile.targets = profile.targets.filter((t) => !removeSet.has(t.id));
          await chrome.storage.local.set({ acConfig: cfg });
        });
        showToast(tr('toastPickCanceled'), '#64748b');
      } else if (addedIds.length) {
        showToast(
          trp(addedIds.length, 'toastPickSavedOne', 'toastPickSavedFew', 'toastPickSavedMany'),
          '#10b981'
        );
      } else {
        showToast(tr('toastPickEnded'), '#64748b');
      }

      notifyState('idle');
      setPickerSafeMode(false);
      if (showMiniHud && showHudOnFinish) {
        hudVisible = true;
        ensureHud();
        updateHud();
      }
      return buildStatus();
    }

    const stopBubble = (e) => e.stopPropagation();
    [undoBtn, doneBtn, cancelBtn].forEach((b) => {
      b.addEventListener('pointerdown', stopBubble);
      b.addEventListener('mousedown', stopBubble);
      b.addEventListener('pointerup', stopBubble);
      b.addEventListener('mouseup', stopBubble);
    });

    undoBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      undoLast();
    });

    doneBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      cleanup(true, true);
    });

    cancelBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      cleanup(false);
    });

    stopPickerFn = cleanup;
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mousedown', blockEvent, true);
    window.addEventListener('pointerdown', blockEvent, true);
    window.addEventListener('mouseup', blockEvent, true);
    window.addEventListener('pointerup', blockEvent, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    notifyState('picking');
    return buildStatus();
  }

  // --- Macro Recorder (Shadow DOM isolated banner + Undo + navigation-safe persistence) ---
  function startRecorder(options = {}) {
    if (recording) return buildStatus();
    const showHudOnFinish = options.showHudOnFinish !== false;
    if (running) stopEngine();
    if (pickerActive && stopPickerFn) stopPickerFn(true);

    recording = true;
    const steps = [];
    let lastClickAt = performance.now();

    const recHost = document.createElement('div');
    recHost.setAttribute('data-ac-overlay', '1');
    recHost.style.cssText =
      'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;';
    const recShadow = recHost.attachShadow({ mode: 'open' });

    const recStyle = document.createElement('style');
    recStyle.textContent = `
      :host { all: initial; }
      .bar {
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 7px 9px 7px 14px;
        border-radius: 999px;
        background: rgba(11, 15, 23, 0.94);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        color: #f8fafc;
        border: 1px solid rgba(239, 68, 68, 0.6);
        font: 600 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48);
        user-select: none;
        white-space: nowrap;
      }
      .btn {
        border: 1px solid rgba(255,255,255,0.18);
        border-radius: 999px;
        background: rgba(255,255,255,0.08);
        color: #e2e8f0;
        font: 600 11px/1 system-ui, sans-serif;
        padding: 6px 9px;
        cursor: pointer;
      }
      .btn:hover:not(:disabled) { background: rgba(255,255,255,0.16); color: #fff; }
      .btn:disabled { opacity: 0.4; cursor: default; }
      .safe-mode {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 5px 7px;
        border: 1px solid rgba(16,185,129,0.28);
        border-radius: 999px;
        background: rgba(16,185,129,0.08);
        color: #a7f3d0;
        font: 600 10.5px/1 system-ui, sans-serif;
        cursor: pointer;
        user-select: none;
      }
      .safe-mode input {
        width: 12px;
        height: 12px;
        margin: 0;
        accent-color: #10b981;
        cursor: pointer;
      }
      .safe-mode.active {
        background: rgba(16,185,129,0.2);
        border-color: rgba(52,211,153,0.68);
        color: #d1fae5;
      }
      .btn-save {
        border: none;
        background: linear-gradient(135deg, #10b981, #059669);
        color: #032016;
        font-weight: 800;
        padding: 6px 12px;
      }
      .btn-save:hover { filter: brightness(1.08); }
    `;

    const bar = document.createElement('div');
    bar.className = 'bar';
    const label = document.createElement('span');
    label.textContent = tr('recPromptZero');
    const safeModeLabel = document.createElement('label');
    safeModeLabel.className = 'safe-mode';
    safeModeLabel.title = tr('recShieldTitle');
    const safeModeToggle = document.createElement('input');
    safeModeToggle.type = 'checkbox';
    safeModeToggle.checked = false;
    safeModeToggle.setAttribute('aria-label', tr('recShieldLabel'));
    const safeModeText = document.createElement('span');
    safeModeText.textContent = tr('recShieldLabel');
    safeModeLabel.append(safeModeToggle, safeModeText);

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'btn';
    undoBtn.textContent = tr('pickerUndo');
    undoBtn.disabled = true;
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn btn-save';
    doneBtn.textContent = tr('recSave');
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = tr('pickerCancel');
    bar.append(label, safeModeLabel, undoBtn, doneBtn, cancelBtn);
    recShadow.append(recStyle, bar);
    document.documentElement.appendChild(recHost);

    let safeModeActive = false;
    let safeOverlayHost = null;

    const setSafeMode = (enabled) => {
      safeModeActive = Boolean(enabled);
      safeModeLabel.classList.toggle('active', safeModeActive);

      if (!safeModeActive) {
        if (safeOverlayHost) safeOverlayHost.remove();
        safeOverlayHost = null;
        return;
      }

      if (safeOverlayHost && safeOverlayHost.isConnected) return;

      safeOverlayHost = document.createElement('div');
      safeOverlayHost.setAttribute('data-ac-overlay', '1');
      safeOverlayHost.setAttribute('aria-hidden', 'true');
      safeOverlayHost.style.cssText =
        'all:initial;position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:auto;display:block;';
      const shieldShadow = safeOverlayHost.attachShadow({ mode: 'closed' });
      const shieldStyle = document.createElement('style');
      shieldStyle.textContent = `
        :host {
          all: initial;
          position: fixed;
          inset: 0;
          width: 100vw;
          height: 100vh;
          pointer-events: auto;
        }
        .veil {
          position: fixed;
          inset: 0;
          width: 100%;
          height: 100%;
          box-sizing: border-box;
          border: 2px solid rgba(16,185,129,0.62);
          background: rgba(16,185,129,0.12);
          box-shadow: inset 0 0 0 2px rgba(16,185,129,0.12);
          cursor: crosshair;
          pointer-events: auto;
          user-select: none;
          -webkit-user-select: none;
        }
      `;
      const veil = document.createElement('div');
      veil.className = 'veil';
      shieldShadow.append(shieldStyle, veil);

      // Highest page-layer z-index, inserted just before the recorder toolbar.
      document.documentElement.insertBefore(safeOverlayHost, recHost);
    };

    safeModeToggle.addEventListener('change', () => {
      setSafeMode(safeModeToggle.checked);
    });

    const refreshLabel = () => {
      label.textContent =
        steps.length === 0
          ? tr('recPromptZero')
          : trp(steps.length, 'recPromptOne', 'recPromptFew', 'recPromptMany');
      undoBtn.disabled = steps.length === 0;
      doneBtn.textContent = steps.length ? tr('recSaveCount', { n: steps.length }) : tr('recSave');
    };

    const recordTargetClick = (target, x, y) => {
      if (!target || target === document.documentElement || target === document.body) return;
      try {
        const now = performance.now();
        if (steps.length > 0) {
          const delta = Math.max(10, Math.min(10000, Math.round(now - lastClickAt)));
          steps[steps.length - 1].intervalMs = delta;
          steps[steps.length - 1].useCustomInterval = true;
        }
        lastClickAt = now;

        const step = buildSmartTarget(target, 50);
        step.fixedInterval = true;
        steps.push(step);
        refreshLabel();
        showRipple(x, y, '#ef4444');
      } catch (_) {
        showToast(tr('toastSaveMacroErr'), '#ef4444');
      }
    };

    const onClickCapture = (e) => {
      const path = e.composedPath ? e.composedPath() : [e.target];
      if (path.some((n) => n === recHost)) return;

      if (safeModeActive) {
        // Block website click handlers and native link/button activation.
        e.preventDefault();
        e.stopPropagation();
        if (e.stopImmediatePropagation) e.stopImmediatePropagation();

        const clickedShield = path.some((n) => n === safeOverlayHost);
        let rawTarget = null;
        if (clickedShield && safeOverlayHost) {
          const previousDisplay = safeOverlayHost.style.display;
          safeOverlayHost.style.display = 'none';
          try {
            rawTarget = document.elementFromPoint(e.clientX, e.clientY);
          } finally {
            safeOverlayHost.style.display = previousDisplay || 'block';
          }
        } else {
          rawTarget = path.find((n) => n && n.nodeType === 1 && !isOwnOverlay(n));
        }

        const target = promoteInteractiveTarget(rawTarget, Boolean(e.altKey));
        recordTargetClick(target, e.clientX, e.clientY);
        return;
      }

      if (path.some((n) => isOwnOverlay(n))) return;
      const rawTarget = path.find((n) => n && n.nodeType === 1);
      const target = promoteInteractiveTarget(rawTarget, Boolean(e.altKey));
      recordTargetClick(target, e.clientX, e.clientY);
    };

    const blockSafePageEvents = (e) => {
      if (!safeModeActive) return;
      const path = e.composedPath ? e.composedPath() : [e.target];
      if (path.some((n) => n === recHost)) return;
      if (e.type === 'contextmenu') e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    };

    const safeBlockedEvents = [
      'pointerdown', 'mousedown', 'pointerup', 'mouseup',
      'auxclick', 'dblclick', 'contextmenu',
    ];

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(true, true);
      }
    };

    const onPageHide = () => {
      if (recording && steps.length) {
        try {
          chrome.runtime.sendMessage({
            type: 'AC_SAVE_RECORDED_STEPS',
            steps,
            pageUrl: location.href,
          });
        } catch (_) {}
      }
    };

    async function finish(save = true, showMiniHud = false) {
      if (!recording) return buildStatus();
      recording = false;
      stopRecordFn = null;
      setSafeMode(false);
      window.removeEventListener('click', onClickCapture, true);
      safeBlockedEvents.forEach((type) =>
        window.removeEventListener(type, blockSafePageEvents, true)
      );
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pagehide', onPageHide);
      recHost.remove();

      if (save && steps.length) {
        try {
          const store = await chrome.storage.local.get(['acConfig']);
          const cfg = S.migrateConfig(store.acConfig);
          const { profile } = S.resolveActiveProfile(cfg, location.href);
          profile.targets.push(...steps);
          await chrome.storage.local.set({ acConfig: cfg });
          showToast(
            trp(steps.length, 'toastSavedStepsOne', 'toastSavedStepsFew', 'toastSavedStepsMany'),
            '#10b981'
          );
        } catch (_) {
          showToast(tr('toastSaveMacroErr'), '#ef4444');
        }
      } else {
        showToast(save ? tr('toastNoSteps') : tr('toastRecordCanceled'), '#64748b');
      }
      notifyState('idle');
      if (showMiniHud && showHudOnFinish) {
        hudVisible = true;
        ensureHud();
        updateHud();
      }
      return buildStatus();
    }

    const stopBubble = (e) => e.stopPropagation();
    [undoBtn, doneBtn, cancelBtn].forEach((b) => {
      b.addEventListener('pointerdown', stopBubble);
      b.addEventListener('mousedown', stopBubble);
      b.addEventListener('pointerup', stopBubble);
      b.addEventListener('mouseup', stopBubble);
    });

    undoBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const removed = steps.pop();
      if (removed) {
        if (steps.length > 0) steps[steps.length - 1].useCustomInterval = false;
        showToast(tr('toastRemovedStep', { label: removed.label }), '#f59e0b');
      }
      refreshLabel();
    });

    doneBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      finish(true, true);
    });

    cancelBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    });

    stopRecordFn = finish;
    window.addEventListener('click', onClickCapture, true);
    safeBlockedEvents.forEach((type) =>
      window.addEventListener(type, blockSafePageEvents, true)
    );
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pagehide', onPageHide);
    notifyState('recording');
    return buildStatus();
  }

  // --- Highlight Target Helper ---
  function highlightTarget(target) {
    const res = findElementSmart(target);
    if (!res.el) {
      showToast(tr('toastNotOnPage'), '#f59e0b');
      return { ok: false, found: false };
    }
    try {
      res.el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    } catch (_) {}
    setTimeout(() => {
      const r = res.el.getBoundingClientRect();
      const box = document.createElement('div');
      box.setAttribute('data-ac-overlay', '1');
      box.style.cssText = [
        'position:fixed',
        `left:${r.left - 3}px`,
        `top:${r.top - 3}px`,
        `width:${r.width + 6}px`,
        `height:${r.height + 6}px`,
        'border:2px solid #06b6d4',
        'background:rgba(6,182,212,0.12)',
        'border-radius:8px',
        'box-shadow:0 0 22px rgba(6,182,212,0.45)',
        'pointer-events:none',
        'z-index:2147483646',
        'transition:opacity 300ms ease',
      ].join(';');
      document.documentElement.appendChild(box);
      setTimeout(() => {
        box.style.opacity = '0';
        setTimeout(() => box.remove(), 320);
      }, 1400);
      if (res.healed) showToast(tr('toastHealed', { kind: res.kind }), '#06b6d4');
    }, 180);
    return { ok: true, found: true, healed: res.healed, kind: res.kind };
  }

  async function testClickTarget(target) {
    const res = findElementSmart(target);
    if (!res.el) {
      showToast(tr('toastNotOnPage'), '#f59e0b');
      return { ok: true, clicked: false };
    }
    const profile = await loadProfile();
    if (!isInViewport(res.el)) {
      try {
        res.el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
      } catch (_) {}
    }
    const ok = await performClick(res.el, profile, true, target, false);
    if (ok) {
      showToast(tr('toastTestClickOk', { label: target.label }), '#06b6d4');
    } else {
      showToast(tr('toastTestClickFail'), '#ef4444');
    }
    return { ok: true, clicked: ok, healed: res.healed, kind: res.kind };
  }

  function buildStatus() {
    return {
      ok: true,
      running,
      paused,
      recording,
      pickerActive,
      hudVisible,
      totalClicks,
      completedCycles,
      cps: Math.round(getCps() * 10) / 10,
      driftMs: getAvgDrift(),
      healTotal,
      activeStepIndex,
      activeAction,
      countdownLeft,
      elapsedSec: getElapsedSec(),
      sparkline: sparkline.slice(-26),
      pageUrl: location.href,
    };
  }

  function onRuntimeMessage(msg, sender, sendResponse) {
    if (!msg || !msg.type) return false;

    if (msg.type === 'AC_STATUS') {
      sendResponse(buildStatus());
      return true;
    }

    if (msg.type === 'AC_START_PICKER') {
      sendResponse(startPicker(msg));
      return true;
    }

    if (msg.type === 'AC_TOGGLE_PICKER') {
      if (pickerActive && stopPickerFn) {
        sendResponse(stopPickerFn(true));
      } else {
        sendResponse(startPicker(msg));
      }
      return true;
    }

    if (msg.type === 'AC_TOGGLE_RECORD') {
      if (recording && stopRecordFn) {
        Promise.resolve(stopRecordFn(true, msg.showHudOnFinish !== false)).then((status) => sendResponse(status));
      } else {
        sendResponse(startRecorder(msg));
      }
      return true;
    }

    if (msg.type === 'AC_TOGGLE_PAUSE') {
      sendResponse(togglePause());
      return true;
    }

    if (msg.type === 'AC_TOGGLE_HUD') {
      hudVisible = !hudVisible;
      ensureHud();
      updateHud();
      sendResponse(buildStatus());
      return true;
    }

    if (msg.type === 'AC_HIGHLIGHT_TARGET') {
      sendResponse(highlightTarget(msg.target));
      return true;
    }

    if (msg.type === 'AC_TEST_CLICK') {
      testClickTarget(msg.target).then((res) => sendResponse(res));
      return true;
    }

    if (msg.type === 'AC_STOP') {
      stopEngine();
      sendResponse(buildStatus());
      return true;
    }

    if (msg.type === 'AC_TOGGLE') {
      if (running) {
        stopEngine();
        sendResponse(buildStatus());
      } else {
        startEngine().then((res) => sendResponse(res));
      }
      return true;
    }

    return false;
  }

  function onStorageChanged(changes, area) {
    if (area === 'local' && changes.acConfig && changes.acConfig.newValue) {
      const nextCfg = S.migrateConfig(changes.acConfig.newValue);
      activeCfg = nextCfg;
      activeLang = I18N ? I18N.normLang(nextCfg.lang) : 'en';
      const { profile } = S.resolveActiveProfile(nextCfg, location.href);
      activeProfile = profile;
      updateHud();
      if (running && activeAction === 'countdown' && countdownLeft > 0) {
        showCountdownOverlay(countdownLeft);
      }
    }
  }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);
  chrome.storage.onChanged.addListener(onStorageChanged);

  window.__acV3Teardown = () => {
    running = false;
    paused = false;
    token += 1;
    detachSafetyGuards();
    hideCountdownOverlay();
    stopSparkSampler();
    if (stopPickerFn) try { stopPickerFn(true); } catch (_) {}
    if (stopRecordFn) try { stopRecordFn(false); } catch (_) {}
    if (hudHost) try { hudHost.remove(); } catch (_) {}
    document.querySelectorAll('[data-ac-overlay],[data-ac-toast]').forEach((n) => n.remove());
    try {
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch (_) {}
  };
})();
