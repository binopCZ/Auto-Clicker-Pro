/* Auto Clicker v4.1 — Shared Config, Migration & Helpers */
(() => {
  function clampNumber(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
  }

  function pluralCz(n, one, few, many) {
    const abs = Math.abs(Math.round(Number(n) || 0));
    if (abs === 1) return one;
    if (abs >= 2 && abs <= 4) return few;
    return many;
  }

  function normalizeTarget(t, idx = 0) {
    const fallbacks = Array.isArray(t.fallbacks)
      ? t.fallbacks
          .filter((f) => f && typeof f.value === 'string' && f.value.trim())
          .map((f) => ({ kind: String(f.kind || 'css'), value: f.value.trim() }))
      : [];

    const normalized = {
      id: t.id || 't_' + Date.now() + '_' + idx + '_' + Math.random().toString(36).slice(2, 5),
      label: String(t.label || 'Target').trim().slice(0, 48) || 'Target',
      selector: String(t.selector || '').trim(),
      fallbacks,
      inShadow: Boolean(t.inShadow || String(t.selector || '').includes('>>>')),
      intervalMs: clampNumber(t.intervalMs, 10, 10000, 50),
      useCustomInterval: Boolean(t.useCustomInterval),
      fixedInterval: Boolean(t.fixedInterval),
      button: ['default', 'left', 'double', 'right', 'middle'].includes(t.button)
        ? t.button
        : 'default',
      enabled: t.enabled !== undefined ? Boolean(t.enabled) : true,
      stability:
        Number.isFinite(Number(t.stability)) && Number(t.stability) > 0
          ? clampNumber(t.stability, 10, 100, 75)
          : 0,
      healCount: clampNumber(t.healCount, 0, 100000, 0),
    };

    if (!normalized.stability) {
      normalized.stability = computeStabilityScore(normalized);
    }
    return normalized;
  }

  function createProfile(overrides = {}) {
    const mode = overrides.mode === 'parallel' ? 'parallel' : 'sequential';

    return {
      id: overrides.id || 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: String(overrides.name || 'Default').trim().slice(0, 32) || 'Default',
      urlPattern: String(overrides.urlPattern || '').trim(),
      mode,
      intervalMs: clampNumber(overrides.intervalMs, 10, 10000, 50),
      jitterMs: clampNumber(overrides.jitterMs, 0, 500, 0),
      jitterType: overrides.jitterType === 'uniform' ? 'uniform' : 'gaussian',
      humanOffset: overrides.humanOffset !== undefined ? Boolean(overrides.humanOffset) : true,
      trustedClick: Boolean(overrides.trustedClick),
      button: ['left', 'double', 'right', 'middle'].includes(overrides.button)
        ? overrides.button
        : 'left',
      maxClicks: clampNumber(overrides.maxClicks, 0, 1000000, 0),
      maxCycles: clampNumber(overrides.maxCycles, 0, 100000, 0),
      maxDurationSec: clampNumber(overrides.maxDurationSec, 0, 86400, 0),
      countdownSec: clampNumber(overrides.countdownSec, 0, 30, 0),
      stopOnMove: Boolean(overrides.stopOnMove),
      stopOnEsc: overrides.stopOnEsc !== undefined ? Boolean(overrides.stopOnEsc) : true,
      showRipple: overrides.showRipple !== undefined ? Boolean(overrides.showRipple) : true,
      showHud: overrides.showHud !== undefined ? Boolean(overrides.showHud) : true,
      soundEnabled: Boolean(overrides.soundEnabled),
      targets: Array.isArray(overrides.targets) ? overrides.targets.map(normalizeTarget) : [],
    };
  }

  function computeStabilityScore(target) {
    if (!target || !target.selector) return 0;
    let score = 45;
    const sel = target.selector;
    const fallbacks = Array.isArray(target.fallbacks) ? target.fallbacks : [];
    const kinds = new Set(fallbacks.map((f) => f.kind));

    if (/data-testid|data-test|data-cy|data-qa/.test(sel) || kinds.has('testid')) score += 32;
    else if (/(^|[\s>])#[a-zA-Z][\w-]*/.test(sel) || kinds.has('id')) score += 26;
    else if (/\[name=/.test(sel) || kinds.has('attr')) score += 18;

    if (/aria-label|role=/.test(sel) || kinds.has('aria')) score += 16;
    if (kinds.has('text')) score += 10;
    if (kinds.has('xpath')) score += 8;
    if (kinds.has('css')) score += 5;

    const nthCount = (sel.match(/:nth-of-type|:nth-child/g) || []).length;
    if (nthCount >= 3) score -= 12;
    else if (nthCount === 2) score -= 6;

    if (target.inShadow) score -= 2;
    if (fallbacks.length >= 2) score += 6;
    if (fallbacks.length >= 3) score += 4;

    return Math.max(20, Math.min(99, Math.round(score)));
  }

  function getOverallStability(targets) {
    const enabled = (targets || []).filter((t) => t.enabled && t.selector);
    if (!enabled.length) return 100;
    const sum = enabled.reduce((acc, t) => acc + (t.stability || computeStabilityScore(t)), 0);
    return Math.round(sum / enabled.length);
  }

  function createDefaultConfig() {
    const defaultProfile = createProfile({
      id: 'default',
      name: 'Default',
      urlPattern: '',
    });
    return {
      version: 3,
      lang: 'en',
      theme: 'dark',
      autoMatchUrl: true,
      activeProfileId: defaultProfile.id,
      profiles: [defaultProfile],
    };
  }

  function migrateConfig(raw) {
    if (!raw || typeof raw !== 'object') {
      return createDefaultConfig();
    }

    const lang = ['en', 'es', 'de', 'cs'].includes(raw.lang) ? raw.lang : 'en';

    if (raw.version === 3 && Array.isArray(raw.profiles) && raw.profiles.length > 0) {
      const profiles = raw.profiles.map((p) => createProfile(p));
      if (!raw.lang && profiles[0].id === 'default' && profiles[0].name === 'Výchozí') {
        profiles[0].name = 'Default';
      }
      const activeExists = profiles.some((p) => p.id === raw.activeProfileId);
      return {
        version: 3,
        lang,
        theme: raw.theme === 'light' ? 'light' : 'dark',
        autoMatchUrl: raw.autoMatchUrl !== undefined ? Boolean(raw.autoMatchUrl) : true,
        activeProfileId: activeExists ? raw.activeProfileId : profiles[0].id,
        profiles,
      };
    }

    const migratedProfile = createProfile({
      id: 'default',
      name: 'Default',
      urlPattern: '',
      mode: raw.mode,
      intervalMs: raw.intervalMs,
      jitterMs: raw.jitterMs,
      jitterType: 'gaussian',
      button: raw.button,
      maxClicks: raw.maxClicks,
      showRipple: raw.showRipple,
      soundEnabled: raw.soundEnabled,
      showHud: true,
      targets: Array.isArray(raw.targets) ? raw.targets : [],
    });

    return {
      version: 3,
      lang,
      theme: raw.theme === 'light' ? 'light' : 'dark',
      autoMatchUrl: true,
      activeProfileId: migratedProfile.id,
      profiles: [migratedProfile],
    };
  }

  function matchUrlPattern(url, pattern) {
    if (!url || !pattern) return false;
    const trimmed = pattern.trim();
    if (!trimmed) return false;
    try {
      if (trimmed.includes('*')) {
        const escaped = trimmed
          .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
          .replace(/\*/g, '.*');
        return new RegExp('^' + escaped + '$', 'i').test(url);
      }
      return url.toLowerCase().includes(trimmed.toLowerCase());
    } catch (_) {
      return false;
    }
  }

  function resolveActiveProfile(cfg, url = '') {
    const safeCfg =
      cfg && cfg.version === 3 && Array.isArray(cfg.profiles) && cfg.profiles.length > 0
        ? cfg
        : migrateConfig(cfg);
    if (safeCfg.autoMatchUrl && url) {
      const matched = safeCfg.profiles.find(
        (p) => p.urlPattern && matchUrlPattern(url, p.urlPattern)
      );
      if (matched) return { profile: matched, matchedByUrl: true, cfg: safeCfg };
    }
    const found =
      safeCfg.profiles.find((p) => p.id === safeCfg.activeProfileId) ||
      safeCfg.profiles[0];
    return { profile: found, matchedByUrl: false, cfg: safeCfg };
  }

  function mouseButtonState(button) {
    switch (button) {
      case 'right':
        return { button: 2, buttons: 2 };
      case 'middle':
        return { button: 1, buttons: 4 };
      default:
        // Left click is also used for the configured double-click mode.
        return { button: 0, buttons: 1 };
    }
  }

  function sampleDelay(baseMs, jitterMs, jitterType = 'gaussian') {
    const safe = Math.max(10, Number(baseMs) || 50);
    const j = Math.max(0, Number(jitterMs) || 0);
    if (j <= 0) return safe;

    if (jitterType === 'uniform') {
      const offset = (Math.random() * 2 - 1) * j;
      return Math.max(10, safe + offset);
    }

    let u1 = 0;
    let u2 = 0;
    while (u1 === 0) u1 = Math.random();
    while (u2 === 0) u2 = Math.random();
    const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    const clampedZ = Math.max(-3, Math.min(3, z)) / 3;
    return Math.max(10, safe + clampedZ * j);
  }

  function formatNumber(n) {
    const num = Number(n) || 0;
    return num.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  globalThis.ACShared = {
    createProfile,
    normalizeTarget,
    clampNumber,
    pluralCz,
    computeStabilityScore,
    getOverallStability,
    createDefaultConfig,
    migrateConfig,
    matchUrlPattern,
    resolveActiveProfile,
    sampleDelay,
    mouseButtonState,
    formatNumber,
  };
})();
