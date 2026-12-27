/* Auto Clicker v3.0 — Popup & Side Panel Controller */
const S = globalThis.ACShared;

let cfg = S.createDefaultConfig();
let activeUrl = '';
let matchedByUrl = false;
let runtime = {
  running: false,
  paused: false,
  recording: false,
  hudVisible: false,
  totalClicks: 0,
  cps: 0,
  driftMs: 0,
  healTotal: 0,
  activeStepIndex: -1,
  sparkline: [],
};

const el = (id) => document.getElementById(id);
const isSidePanel = new URLSearchParams(location.search).get('view') === 'sidepanel';
if (isSidePanel) {
  document.body.classList.add('sidepanel');
  const spBtn = el('sidepanel-btn');
  if (spBtn) spBtn.style.display = 'none';
}

function getProfile() {
  return S.resolveActiveProfile(cfg, activeUrl).profile;
}

async function save() {
  await chrome.storage.local.set({ acConfig: cfg });
}

function showError(msg) {
  const box = el('error-msg');
  if (!msg) {
    box.hidden = true;
    box.textContent = '';
  } else {
    box.hidden = false;
    box.textContent = msg;
  }
}

// --- SVG Sparkline & Gaussian Bell Curve ---
function renderSparkline() {
  const line = el('spark-line');
  const area = el('spark-area');
  const dot = el('spark-dot');
  const W = 320;
  const H = 54;
  const padX = 4;
  const padY = 6;

  let pts = runtime.sparkline && runtime.sparkline.length > 1
    ? runtime.sparkline.slice(-26)
    : [];

  if (!pts.length) {
    const p = getProfile();
    const targetCps = Math.round((1000 / Math.max(20, p.intervalMs)) * 10) / 10;
    // Calm subtle baseline wave when idle
    pts = [0.22, 0.25, 0.23, 0.31, 0.28, 0.36, 0.34, 0.42, 0.39, 0.48].map(
      (k) => Math.max(0.5, k * targetCps)
    );
  }

  const maxVal = Math.max(1, ...pts) * 1.15;
  const stepX = (W - padX * 2) / Math.max(1, pts.length - 1);

  const coords = pts.map((v, i) => ({
    x: padX + i * stepX,
    y: H - padY - (v / maxVal) * (H - padY * 2),
  }));

  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const cur = coords[i];
    const cx = ((prev.x + cur.x) / 2).toFixed(1);
    d += ` C ${cx} ${prev.y.toFixed(1)}, ${cx} ${cur.y.toFixed(1)}, ${cur.x.toFixed(1)} ${cur.y.toFixed(1)}`;
  }

  const last = coords[coords.length - 1];
  const areaD = `${d} L ${last.x.toFixed(1)} ${H} L ${coords[0].x.toFixed(1)} ${H} Z`;

  line.setAttribute('d', d);
  area.setAttribute('d', areaD);
  dot.setAttribute('cx', last.x.toFixed(1));
  dot.setAttribute('cy', last.y.toFixed(1));
}

function renderBellCurve(jitterMs, jitterType) {
  const line = el('bell-line');
  const area = el('bell-area');
  const W = 74;
  const H = 34;

  const pts = [];
  const samples = 24;
  if (jitterType === 'uniform' && jitterMs > 0) {
    const spread = 0.25 + Math.min(0.7, jitterMs / 140);
    const x1 = W * (0.5 - spread / 2);
    const x2 = W * (0.5 + spread / 2);
    const d = `M 2 ${H - 2} L ${x1.toFixed(1)} ${H - 2} L ${x1.toFixed(1)} 9 L ${x2.toFixed(1)} 9 L ${x2.toFixed(1)} ${H - 2} L ${W - 2} ${H - 2}`;
    line.setAttribute('d', d);
    area.setAttribute('d', `${d} L ${W - 2} ${H} L 2 ${H} Z`);
    return;
  }

  const sigma = 0.14 + Math.min(0.32, (jitterMs / 120) * 0.28);
  for (let i = 0; i <= samples; i++) {
    const t = i / samples; // 0..1
    const z = (t - 0.5) / sigma;
    const g = Math.exp(-0.5 * z * z);
    const x = 2 + t * (W - 4);
    const y = H - 3 - g * (H - 8);
    pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  const d = pts.join(' ');
  line.setAttribute('d', d);
  area.setAttribute('d', `${d} L ${W - 2} ${H} L 2 ${H} Z`);
}

// --- Targets List ---
function renderTargets(profile) {
  const list = el('target-list');
  list.innerHTML = '';

  const targets = profile.targets || [];
  const stability = S.getOverallStability(targets);
  const badge = el('stability-badge');
  badge.textContent = `${stability} % stabilita`;
  badge.classList.toggle('warn', stability < 70);

  if (!targets.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      'Zatím žádné cíle. Klikni na „+ Vybrat ze stránky“ nebo stiskni Alt+Shift+P.';
    list.appendChild(empty);
    return;
  }

  targets.forEach((t, i) => {
    const row = document.createElement('div');
    row.className = 'target-row' + (t.enabled ? '' : ' disabled');

    const num = document.createElement('span');
    num.className = 'step-badge' + (i % 3 === 1 ? ' cyan' : i % 3 === 2 ? ' amber' : '');
    num.textContent = String(i + 1);

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(t.enabled);
    cb.style.accentColor = 'var(--accent)';
    cb.title = 'Aktivní';
    cb.addEventListener('change', async () => {
      t.enabled = cb.checked;
      await save();
      render();
    });

    const info = document.createElement('div');
    info.className = 'target-info';

    const nameRow = document.createElement('div');
    nameRow.className = 'target-name-row';
    const name = document.createElement('div');
    name.className = 'target-name';
    name.textContent = t.label;
    name.title = 'Dvojklik pro přejmenování';
    name.addEventListener('dblclick', async () => {
      const next = prompt('Nový název cíle:', t.label);
      if (next && next.trim()) {
        t.label = next.trim().slice(0, 48);
        await save();
        render();
      }
    });
    nameRow.appendChild(name);

    const metaRow = document.createElement('div');
    metaRow.className = 'target-meta-row';
    const sel = document.createElement('span');
    sel.className = 'sel-chip';
    sel.textContent = t.inShadow ? `Shadow · ${t.selector}` : t.selector;
    sel.title = t.selector;
    metaRow.appendChild(sel);

    if (t.fallbacks && t.fallbacks.length > 0) {
      const fb = document.createElement('span');
      fb.className = 'fb-pill';
      fb.textContent = `×${t.fallbacks.length}`;
      fb.title = `Auto-heal záložní selektory: ${t.fallbacks.map((f) => f.kind).join(', ')}`;
      metaRow.appendChild(fb);
    }

    info.append(nameRow, metaRow);

    const actions = document.createElement('div');
    actions.className = 'target-actions';

    const msInput = document.createElement('input');
    msInput.type = 'number';
    msInput.className = 'target-ms';
    msInput.min = 20;
    msInput.max = 10000;
    msInput.value = t.intervalMs || profile.intervalMs;
    msInput.title = 'Vlastní interval pro tento cíl (ms)';
    msInput.addEventListener('change', async () => {
      t.intervalMs = S.clampNumber(msInput.value, 20, 10000, profile.intervalMs);
      t.useCustomInterval = true;
      await save();
    });

    const locateBtn = document.createElement('button');
    locateBtn.type = 'button';
    locateBtn.className = 'mini-icon-btn';
    locateBtn.title = 'Zvýraznit cíl na stránce';
    locateBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
    locateBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({
        type: 'AC_TO_TAB',
        payload: { type: 'AC_HIGHLIGHT_TARGET', target: t },
      });
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-icon-btn del';
    delBtn.title = 'Odebrat cíl';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', async () => {
      profile.targets = profile.targets.filter((x) => x.id !== t.id);
      await save();
      render();
    });

    actions.append(msInput, locateBtn, delBtn);
    row.append(num, cb, info, actions);
    list.appendChild(row);
  });
}

// --- Workflow Timeline ---
function renderWorkflow(profile) {
  const list = el('workflow-list');
  list.innerHTML = '';

  const totalHeals =
    (profile.targets || []).reduce((acc, t) => acc + (t.healCount || 0), 0) +
    (runtime.healTotal || 0);
  el('wf-heal-badge').textContent = `Auto-heal ${totalHeals}×`;

  const targets = profile.targets || [];
  if (!targets.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      'Nahraj makro kliků nebo přidej cíle v záložce Cíle pro vytvoření chytrého Workflow.';
    list.appendChild(empty);
    return;
  }

  targets.forEach((t, i) => {
    const step = document.createElement('div');
    step.className = 'wf-step';

    const rail = document.createElement('div');
    rail.className = 'wf-rail';
    const badge = document.createElement('span');
    badge.className = 'step-badge' + (i % 3 === 1 ? ' cyan' : i % 3 === 2 ? ' amber' : '');
    badge.textContent = String(i + 1);
    const line = document.createElement('div');
    line.className = 'wf-line';
    rail.append(badge, line);

    const card = document.createElement('div');
    card.className =
      'wf-card' + (runtime.running && runtime.activeStepIndex === i ? ' active-step' : '');

    const head = document.createElement('div');
    head.className = 'wf-head';
    const title = document.createElement('span');
    title.className = 'target-name';
    title.textContent = t.label;

    const tools = document.createElement('div');
    tools.className = 'target-actions';
    const up = document.createElement('button');
    up.type = 'button';
    up.className = 'mini-icon-btn';
    up.textContent = '↑';
    up.disabled = i === 0;
    up.addEventListener('click', async () => {
      if (i === 0) return;
      const arr = profile.targets;
      [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
      await save();
      render();
    });

    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'mini-icon-btn';
    down.textContent = '↓';
    down.disabled = i === targets.length - 1;
    down.addEventListener('click', async () => {
      if (i >= targets.length - 1) return;
      const arr = profile.targets;
      [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
      await save();
      render();
    });

    tools.append(up, down);
    head.append(title, tools);

    const controls = document.createElement('div');
    controls.className = 'wf-controls';

    const condSel = document.createElement('select');
    [
      ['visible', 'Pokud viditelné'],
      ['wait_visible', 'Počkat na prvek'],
      ['text_match', 'Obsahuje text'],
      ['always', 'Vždy kliknout'],
    ].forEach(([val, lbl]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      if (t.condition === val) opt.selected = true;
      condSel.appendChild(opt);
    });
    condSel.addEventListener('change', async () => {
      t.condition = condSel.value;
      await save();
      render();
    });

    const missSel = document.createElement('select');
    [
      ['skip', 'Chybí → přeskočit'],
      ['scroll_retry', 'Chybí → scroll'],
      ['wait', 'Chybí → čekat'],
    ].forEach(([val, lbl]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      if (t.onMissing === val) opt.selected = true;
      missSel.appendChild(opt);
    });
    missSel.addEventListener('change', async () => {
      t.onMissing = missSel.value;
      await save();
    });

    controls.append(condSel, missSel);
    card.append(head, controls);

    if (t.condition === 'text_match') {
      const matchInput = document.createElement('input');
      matchInput.type = 'text';
      matchInput.className = 'wf-match-input';
      matchInput.placeholder = 'Hledaný text v prvku…';
      matchInput.value = t.matchText || '';
      matchInput.addEventListener('input', async () => {
        t.matchText = matchInput.value;
        await save();
      });
      card.appendChild(matchInput);
    }

    step.append(rail, card);
    list.appendChild(step);
  });

  el('wf-enable-cond-btn').textContent =
    profile.mode === 'conditional' ? '✓ Režim aktivní' : 'Aktivovat režim';
}

// --- Profiles UI ---
function renderProfiles(profile) {
  const sel = el('profile-select');
  sel.innerHTML = '';
  cfg.profiles.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.urlPattern ? `${p.name} (${p.urlPattern})` : p.name;
    if (p.id === profile.id) opt.selected = true;
    sel.appendChild(opt);
  });

  el('profile-name').value = profile.name;
  el('profile-url').value = profile.urlPattern || '';
  el('auto-match-toggle').checked = Boolean(cfg.autoMatchUrl);

  const chip = el('profile-chip');
  el('profile-chip-name').textContent = profile.name;
  chip.classList.toggle('matched', matchedByUrl);
  chip.title = matchedByUrl
    ? `Profil „${profile.name}“ automaticky vybrán podle URL`
    : `Aktivní profil: ${profile.name}`;
  el('prof-del-btn').disabled = cfg.profiles.length <= 1;
}

// --- Live Status Sync ---
function renderStatusOnly() {
  const pill = el('status-pill');
  const txt = el('status-text');
  const logo = el('logo-wrap');
  const btn = el('toggle-btn');
  const toggleLbl = el('toggle-label');
  const toggleKbd = el('toggle-kbd');
  const pauseBtn = el('pause-btn');
  const recBtn = el('record-btn');

  pill.classList.remove('running', 'paused', 'recording');
  logo.classList.toggle('running', runtime.running && !runtime.paused);
  recBtn.classList.toggle('recording', runtime.recording);

  if (runtime.recording) {
    pill.classList.add('recording');
    txt.textContent = 'Nahrávání';
  } else if (runtime.running && runtime.paused) {
    pill.classList.add('paused');
    txt.textContent = 'Pozastaveno';
  } else if (runtime.running) {
    pill.classList.add('running');
    txt.textContent = 'Běží';
  } else {
    txt.textContent = 'Připraveno';
  }

  const profile = getProfile();
  const displayCps = runtime.running
    ? Number(runtime.cps || 0).toFixed(1)
    : (1000 / Math.max(20, profile.intervalMs)).toFixed(1);
  el('cps-value').textContent = displayCps;
  el('clicks-value').textContent = S.formatNumber(runtime.totalClicks || 0);
  el('drift-value').textContent = Number(runtime.driftMs || 0).toFixed(1);

  btn.classList.toggle('running', runtime.running);
  toggleLbl.textContent = runtime.running ? 'Zastavit' : 'Spustit';
  toggleKbd.textContent = 'Alt+Shift+S';

  pauseBtn.hidden = !runtime.running;
  pauseBtn.classList.toggle('paused', runtime.paused);
  pauseBtn.innerHTML = runtime.paused
    ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M7 5l12 7-12 7V5z"/></svg>'
    : '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';

  el('hud-toggle-btn').classList.toggle('active', Boolean(runtime.hudVisible));
  renderSparkline();
}

function render() {
  document.documentElement.setAttribute('data-theme', cfg.theme || 'dark');
  const resolved = S.resolveActiveProfile(cfg, activeUrl);
  const profile = resolved.profile;
  matchedByUrl = resolved.matchedByUrl;

  el('interval-input').value = profile.intervalMs;
  el('jitter-range').value = profile.jitterMs;
  el('jitter-readout').textContent = `±${profile.jitterMs} ms`;
  el('btn-type').value = profile.button;
  el('jitter-type').value = profile.jitterType;
  el('max-clicks').value = profile.maxClicks;
  el('max-duration').value = profile.maxDurationSec;
  el('offset-toggle').checked = Boolean(profile.humanOffset);
  el('hud-pref-toggle').checked = Boolean(profile.showHud);
  el('ripple-toggle').checked = Boolean(profile.showRipple);
  el('sound-toggle').checked = Boolean(profile.soundEnabled);

  const enabledCount = (profile.targets || []).filter((t) => t.enabled).length;
  el('targets-count').textContent = String(enabledCount);

  document.querySelectorAll('.presets button').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.ms) === profile.intervalMs);
  });

  document.querySelectorAll('.segmented-3 button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === profile.mode);
  });

  const hints = {
    sequential: 'Anti-drift · Sekvenční pořadí',
    parallel: 'Anti-drift · Nezávislé smyčky',
    conditional: 'Workflow · Podmínky & auto-scroll',
  };
  el('match-hint').textContent = matchedByUrl
    ? `URL profil: ${profile.name}`
    : hints[profile.mode] || 'Anti-drift · Lokálně';

  renderBellCurve(profile.jitterMs, profile.jitterType);
  renderTargets(profile);
  renderWorkflow(profile);
  renderProfiles(profile);
  renderStatusOnly();
}

// --- Tab Navigation ---
function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach((t) =>
    t.classList.toggle('active', t.dataset.tab === tabName)
  );
  document.querySelectorAll('.panel').forEach((p) =>
    p.classList.toggle('active', p.id === 'panel-' + tabName)
  );
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});

el('profile-chip').addEventListener('click', () => switchTab('settings'));

// --- Event Wiring ---
el('theme-btn').addEventListener('click', async () => {
  cfg.theme = cfg.theme === 'dark' ? 'light' : 'dark';
  await save();
  render();
});

el('sidepanel-btn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'AC_OPEN_SIDEPANEL' }, (res) => {
    if (res && res.ok) window.close();
    else showError('Boční panel není v tomto prohlížeči podporován.');
  });
});

el('interval-input').addEventListener('input', async (e) => {
  const p = getProfile();
  p.intervalMs = S.clampNumber(e.target.value, 20, 10000, 100);
  await save();
  render();
});

document.querySelectorAll('.presets button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    getProfile().intervalMs = Number(btn.dataset.ms);
    await save();
    render();
  });
});

el('jitter-range').addEventListener('input', async (e) => {
  getProfile().jitterMs = Number(e.target.value) || 0;
  await save();
  render();
});

document.querySelectorAll('.segmented-3 button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    getProfile().mode = btn.dataset.mode;
    await save();
    render();
  });
});

el('hud-toggle-btn').addEventListener('click', () => {
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_TOGGLE_HUD' } },
    (res) => {
      if (res && res.ok) {
        runtime = { ...runtime, ...res };
        renderStatusOnly();
      } else {
        showError('Na této systémové stránce nelze zobrazit Mini-HUD.');
      }
    }
  );
});

function formatTabError(res, fallback) {
  if (!res) return fallback || 'Nepodařilo se spojit se stránkou. Zkus stránku obnovit (F5).';
  if (res.error === 'restricted') return 'Na této systémové stránce prohlížeče nelze pracovat.';
  if (res.error === 'file-restricted') {
    return 'Pro lokální soubory (file://) povol „Přístup k adresám URL souborů“ v chrome://extensions.';
  }
  if (res.error === 'no-tab') return 'Nenalezen žádný aktivní list prohlížeče.';
  if (res.error === 'inject-failed') {
    return 'Nepodařilo se připojit ke stránce. Obnov stránku (F5) a zkus to znovu.';
  }
  return fallback || 'Akce se nezdařila.';
}

// Targets tab
el('picker-btn').addEventListener('click', () => {
  showError('');
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_START_PICKER' } },
    (res) => {
      void chrome.runtime.lastError;
      if (!res || !res.ok) {
        showError(formatTabError(res, 'Na této stránce nelze vybírat prvky.'));
        return;
      }
      if (!isSidePanel) window.close();
    }
  );
});

el('add-manual-btn').addEventListener('click', () => {
  el('manual-form').hidden = !el('manual-form').hidden;
  if (!el('manual-form').hidden) el('manual-label').focus();
});

el('manual-cancel').addEventListener('click', () => {
  el('manual-form').hidden = true;
});

el('manual-save').addEventListener('click', async () => {
  const label = el('manual-label').value.trim() || 'Ruční cíl';
  const selector = el('manual-selector').value.trim();
  if (!selector) {
    showError('Zadej CSS nebo Shadow DOM selektor.');
    return;
  }
  showError('');
  const p = getProfile();
  const t = S.normalizeTarget({
    label,
    selector,
    intervalMs: p.intervalMs,
    fallbacks: [],
    enabled: true,
  });
  p.targets.push(t);
  await save();
  el('manual-label').value = '';
  el('manual-selector').value = '';
  el('manual-form').hidden = true;
  render();
});

// Workflow tab
el('wf-record-btn').addEventListener('click', () => triggerRecord());
el('wf-enable-cond-btn').addEventListener('click', async () => {
  getProfile().mode = 'conditional';
  await save();
  render();
});

// Profiles & Settings
el('profile-select').addEventListener('change', async (e) => {
  cfg.activeProfileId = e.target.value;
  cfg.autoMatchUrl = false;
  await save();
  render();
});

el('profile-name').addEventListener('input', async (e) => {
  getProfile().name = e.target.value.slice(0, 32) || 'Profil';
  await save();
  renderProfiles(getProfile());
});

el('profile-url').addEventListener('input', async (e) => {
  getProfile().urlPattern = e.target.value.trim();
  await save();
});

el('auto-match-toggle').addEventListener('change', async (e) => {
  cfg.autoMatchUrl = e.target.checked;
  await save();
  render();
});

el('prof-add-btn').addEventListener('click', async () => {
  let host = '';
  try {
    if (activeUrl && activeUrl.startsWith('http')) {
      host = `*://*.${new URL(activeUrl).hostname.replace(/^www\./, '')}/*`;
    }
  } catch (_) {}
  const p = S.createProfile({
    name: `Profil ${cfg.profiles.length + 1}`,
    urlPattern: host,
  });
  cfg.profiles.push(p);
  cfg.activeProfileId = p.id;
  await save();
  render();
});

el('prof-dup-btn').addEventListener('click', async () => {
  const cur = getProfile();
  const copy = S.createProfile({
    ...JSON.parse(JSON.stringify(cur)),
    id: undefined,
    name: `${cur.name} (kopie)`.slice(0, 32),
  });
  cfg.profiles.push(copy);
  cfg.activeProfileId = copy.id;
  await save();
  render();
});

el('prof-del-btn').addEventListener('click', async () => {
  if (cfg.profiles.length <= 1) return;
  const cur = getProfile();
  cfg.profiles = cfg.profiles.filter((p) => p.id !== cur.id);
  cfg.activeProfileId = cfg.profiles[0].id;
  await save();
  render();
});

el('btn-type').addEventListener('change', async (e) => {
  getProfile().button = e.target.value;
  await save();
});

el('jitter-type').addEventListener('change', async (e) => {
  getProfile().jitterType = e.target.value;
  await save();
  render();
});

el('max-clicks').addEventListener('input', async (e) => {
  getProfile().maxClicks = S.clampNumber(e.target.value, 0, 1000000, 0);
  await save();
});

el('max-duration').addEventListener('input', async (e) => {
  getProfile().maxDurationSec = S.clampNumber(e.target.value, 0, 86400, 0);
  await save();
});

el('offset-toggle').addEventListener('change', async (e) => {
  getProfile().humanOffset = e.target.checked;
  await save();
});

el('hud-pref-toggle').addEventListener('change', async (e) => {
  getProfile().showHud = e.target.checked;
  await save();
});

el('ripple-toggle').addEventListener('change', async (e) => {
  getProfile().showRipple = e.target.checked;
  await save();
});

el('sound-toggle').addEventListener('change', async (e) => {
  getProfile().soundEnabled = e.target.checked;
  await save();
});

// Export / Import JSON
el('export-btn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `auto-clicker-v3-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

el('import-btn').addEventListener('click', () => el('import-file').click());
el('import-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text());
    cfg = S.migrateConfig(raw);
    await save();
    render();
    showError('');
  } catch (_) {
    showError('Neplatný JSON soubor.');
  }
  e.target.value = '';
});

// Footer Controls
el('toggle-btn').addEventListener('click', () => {
  showError('');
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_TOGGLE' } },
    (res) => {
      void chrome.runtime.lastError;
      if (res && res.error === 'no-targets') {
        showError('Nejdřív přidej alespoň jeden aktivní cíl.');
        switchTab('targets');
        return;
      }
      if (!res || !res.ok) {
        showError(formatTabError(res, 'Na této stránce nelze klikat.'));
        return;
      }
      runtime = { ...runtime, ...res };
      render();
    }
  );
});

el('pause-btn').addEventListener('click', () => {
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_TOGGLE_PAUSE' } },
    (res) => {
      void chrome.runtime.lastError;
      if (res && res.ok) {
        runtime = { ...runtime, ...res };
        renderStatusOnly();
      }
    }
  );
});

function triggerRecord() {
  showError('');
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_TOGGLE_RECORD' } },
    (res) => {
      void chrome.runtime.lastError;
      if (!res || !res.ok) {
        showError(formatTabError(res, 'Na této stránce nelze nahrávat makro.'));
        return;
      }
      runtime = { ...runtime, ...res };
      renderStatusOnly();
      if (res.recording && !isSidePanel) window.close();
    }
  );
}

el('record-btn').addEventListener('click', triggerRecord);

// Live polling & storage sync
function pollStatus() {
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_STATUS' } },
    (res) => {
      void chrome.runtime.lastError;
      if (res && typeof res.running === 'boolean') {
        const prevStep = runtime.activeStepIndex;
        runtime = { ...runtime, ...res };
        if (res.tabUrl && res.tabUrl !== activeUrl) {
          activeUrl = res.tabUrl;
          render();
          return;
        }
        renderStatusOnly();
        if (prevStep !== runtime.activeStepIndex && el('panel-workflow').classList.contains('active')) {
          renderWorkflow(getProfile());
        }
      }
    }
  );
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.acConfig && changes.acConfig.newValue) {
    cfg = S.migrateConfig(changes.acConfig.newValue);
    render();
  }
});

async function init() {
  const store = await chrome.storage.local.get(['acConfig']);
  cfg = S.migrateConfig(store.acConfig);
  render();

  chrome.runtime.sendMessage({ type: 'AC_ACTIVE_TAB_INFO' }, (info) => {
    void chrome.runtime.lastError;
    if (info && info.url && info.url !== activeUrl) {
      activeUrl = info.url;
      render();
    }
    pollStatus();
  });

  setInterval(pollStatus, 450);
}

init();
