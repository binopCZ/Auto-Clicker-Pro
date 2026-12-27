/* Auto Clicker v3.2 — Shared Config, Migration & Helpers */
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
      label: String(t.label || 'Cíl').trim().slice(0, 48) || 'Cíl',
      selector: String(t.selector || '').trim(),
      fallbacks,
      inShadow: Boolean(t.inShadow || String(t.selector || '').includes('>>>')),
      intervalMs: clampNumber(t.intervalMs, 20, 10000, 100),
      useCustomInterval: Boolean(t.useCustomInterval),
      button: ['default', 'left', 'double', 'right', 'middle'].includes(t.button)
        ? t.button
        : 'default',
      enabled: t.enabled !== undefined ? Boolean(t.enabled) : true,
      condition: ['always', 'visible', 'wait_visible', 'text_match'].includes(t.condition)
        ? t.condition
        : 'visible',
      matchText: String(t.matchText || '').slice(0, 80),
      onMissing: ['default', 'skip', 'scroll_retry', 'wait'].includes(t.onMissing)
        ? t.onMissing
        : 'default',
      waitTimeoutMs: clampNumber(t.waitTimeoutMs, 200, 15000, 2500),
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
    const mode = ['sequential', 'parallel', 'conditional'].includes(overrides.mode)
      ? overrides.mode
      : 'sequential';

    const scrollDirection = ['down', 'up', 'both'].includes(overrides.scrollDirection)
      ? overrides.scrollDirection
      : 'down';

    const defaultOnMissing = ['scroll_retry', 'wait', 'skip'].includes(overrides.defaultOnMissing)
      ? overrides.defaultOnMissing
      : 'scroll_retry';

    return {
      id: overrides.id || 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      name: String(overrides.name || 'Výchozí').trim().slice(0, 32) || 'Výchozí',
      urlPattern: String(overrides.urlPattern || '').trim(),
      mode,
      intervalMs: clampNumber(overrides.intervalMs, 20, 10000, 100),
      jitterMs: clampNumber(overrides.jitterMs, 0, 500, 15),
      jitterType: overrides.jitterType === 'uniform' ? 'uniform' : 'gaussian',
      humanOffset: overrides.humanOffset !== undefined ? Boolean(overrides.humanOffset) : true,
      button: ['left', 'double', 'right', 'middle'].includes(overrides.button)
        ? overrides.button
        : 'left',
      maxClicks: clampNumber(overrides.maxClicks, 0, 1000000, 0),
      maxCycles: clampNumber(overrides.maxCycles, 0, 100000, 0),
      maxDurationSec: clampNumber(overrides.maxDurationSec, 0, 86400, 0),
      showRipple: overrides.showRipple !== undefined ? Boolean(overrides.showRipple) : true,
      showHud: overrides.showHud !== undefined ? Boolean(overrides.showHud) : true,
      soundEnabled: Boolean(overrides.soundEnabled),
      // Smart mode & Scroll configuration
      defaultOnMissing,
      autoScrollToTarget:
        overrides.autoScrollToTarget !== undefined ? Boolean(overrides.autoScrollToTarget) : true,
      scrollDirection,
      scrollStepPx: clampNumber(overrides.scrollStepPx, 80, 2500, 450),
      scrollMaxAttempts: clampNumber(overrides.scrollMaxAttempts, 1, 20, 5),
      scrollDelayMs: clampNumber(overrides.scrollDelayMs, 100, 3000, 400),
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
      name: 'Výchozí',
      urlPattern: '',
    });
    return {
      version: 3,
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

    if (raw.version === 3 && Array.isArray(raw.profiles) && raw.profiles.length > 0) {
      const profiles = raw.profiles.map((p) => createProfile(p));
      const activeExists = profiles.some((p) => p.id === raw.activeProfileId);
      return {
        version: 3,
        theme: raw.theme === 'light' ? 'light' : 'dark',
        autoMatchUrl: raw.autoMatchUrl !== undefined ? Boolean(raw.autoMatchUrl) : true,
        activeProfileId: activeExists ? raw.activeProfileId : profiles[0].id,
        profiles,
      };
    }

    const migratedProfile = createProfile({
      id: 'default',
      name: 'Výchozí',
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

  function sampleDelay(baseMs, jitterMs, jitterType = 'gaussian') {
    const safe = Math.max(20, Number(baseMs) || 100);
    const j = Math.max(0, Number(jitterMs) || 0);
    if (j <= 0) return safe;

    if (jitterType === 'uniform') {
      const offset = (Math.random() * 2 - 1) * j;
      return Math.max(20, safe + offset);
    }

    let u1 = 0;
    let u2 = 0;
    while (u1 === 0) u1 = Math.random();
    while (u2 === 0) u2 = Math.random();
    const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    const clampedZ = Math.max(-3, Math.min(3, z)) / 3;
    return Math.max(20, safe + clampedZ * j);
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
    formatNumber,
  };
})();
