/* Auto Clicker v3.1 — Popup & Side Panel Controller */
const S = globalThis.ACShared;

let cfg = S.createDefaultConfig();
let activeUrl = '';
let cachedWindowId = null;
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

function formatTabError(res, fallback) {
  if (!res) return fallback || 'Nepodařilo se spojit se stránkou. Zkus stránku obnovit (F5).';
  if (res.error === 'restricted') return 'Na této systémové stránce prohlížeče nelze klikat.';
  if (res.error === 'file-restricted') {
    return 'Pro lokální soubory (file://) povol „Přístup k adresám URL souborů“ v chrome://extensions.';
  }
  if (res.error === 'no-tab') return 'Nenalezen žádný aktivní list prohlížeče.';
  if (res.error === 'inject-failed') {
    return 'Nepodařilo se připojit ke stránce. Obnov stránku (F5) a zkus to znovu.';
  }
  return fallback || 'Akce se nezdařila.';
}

// --- SVG Sparkline & Gaussian Bell Curve ---
function renderSparkline() {
  const line = el('spark-line');
  const area = el('spark-area');
  const dot = el('spark-dot');
  const W = 320;
  const H = 46;
  const padX = 4;
  const padY = 6;

  let pts =
    runtime.sparkline && runtime.sparkline.length > 1
      ? runtime.sparkline.slice(-26)
      : [];

  if (!pts.length) {
    const p = getProfile();
    const targetCps = Math.round((1000 / Math.max(20, p.intervalMs)) * 10) / 10;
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

  if (jitterType === 'uniform' && jitterMs > 0) {
    const spread = 0.25 + Math.min(0.7, jitterMs / 140);
    const x1 = W * (0.5 - spread / 2);
    const x2 = W * (0.5 + spread / 2);
    const d = `M 2 ${H - 2} L ${x1.toFixed(1)} ${H - 2} L ${x1.toFixed(1)} 9 L ${x2.toFixed(1)} 9 L ${x2.toFixed(1)} ${H - 2} L ${W - 2} ${H - 2}`;
    line.setAttribute('d', d);
    area.setAttribute('d', `${d} L ${W - 2} ${H} L 2 ${H} Z`);
    return;
  }

  const pts = [];
  const samples = 24;
  const sigma = 0.14 + Math.min(0.32, (jitterMs / 120) * 0.28);
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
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

// --- Inline Rename (No window.prompt, which closes Chrome popups!) ---
function startInlineRename(nameEl, target) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'inline-rename';
  input.value = target.label;
  input.maxLength = 48;

  let done = false;
  const commit = async (saveChange) => {
    if (done) return;
    done = true;
    const val = input.value.trim();
    if (saveChange && val) {
      target.label = val.slice(0, 48);
      await save();
    }
    render();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      commit(false);
    }
  });
  input.addEventListener('blur', () => commit(true));

  nameEl.replaceWith(input);
  input.focus();
  input.select();
}

// --- Targets List ---
function renderTargets(profile) {
  const list = el('target-list');
  list.innerHTML = '';

  const targets = profile.targets || [];
  const stability = S.getOverallStability(targets);
  const badge = el('stability-badge');
  const labelWord = stability >= 85 ? 'Spolehlivé' : stability >= 65 ? 'Dobré' : 'Křehké';
  badge.textContent = `${labelWord} · ${stability} %`;
  badge.classList.toggle('warn', stability < 70);

  el('clear-targets-btn').hidden = targets.length < 2;

  if (!targets.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      'Zatím nemáš vybrané žádné tlačítko. Klikni dole na „+ Vybrat ze stránky“ nebo stiskni Alt+Shift+P.';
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
    cb.title = 'Zapnout nebo vypnout tento cíl';
    cb.addEventListener('change', async () => {
      t.enabled = cb.checked;
      await save();
      render();
    });

    const info = document.createElement('div');
    info.className = 'target-info';

    const name = document.createElement('div');
    name.className = 'target-name';
    name.textContent = t.label;
    name.title = 'Dvojklikem přejmenuješ';
    name.addEventListener('dblclick', () => startInlineRename(name, t));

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
      const n = t.fallbacks.length;
      fb.textContent = n === 1 ? '1 záloha' : n < 5 ? `${n} zálohy` : `${n} záloh`;
      fb.title = `Záložní způsoby nalezení: ${t.fallbacks.map((f) => f.kind).join(', ')}`;
      metaRow.appendChild(fb);
    }

    info.append(name, metaRow);

    const actions = document.createElement('div');
    actions.className = 'target-actions';

    const msWrap = document.createElement('div');
    msWrap.className = 'input-suffix mini';
    const msInput = document.createElement('input');
    msInput.type = 'number';
    msInput.min = 20;
    msInput.max = 10000;
    msInput.value = t.useCustomInterval ? t.intervalMs : profile.intervalMs;
    msInput.title = 'Prodleva po kliknutí na tento cíl (ms)';
    msInput.addEventListener('change', async () => {
      const val = S.clampNumber(msInput.value, 20, 10000, profile.intervalMs);
      t.intervalMs = val;
      t.useCustomInterval = val !== profile.intervalMs;
      await save();
      render();
    });
    const msUnit = document.createElement('span');
    msUnit.textContent = 'ms';
    msWrap.append(msInput, msUnit);

    const renameBtn = document.createElement('button');
    renameBtn.type = 'button';
    renameBtn.className = 'mini-icon-btn';
    renameBtn.title = 'Přejmenovat';
    renameBtn.textContent = '✎';
    renameBtn.addEventListener('click', () => startInlineRename(name, t));

    const locateBtn = document.createElement('button');
    locateBtn.type = 'button';
    locateBtn.className = 'mini-icon-btn';
    locateBtn.title = 'Ukázat na stránce';
    locateBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
    locateBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage(
        { type: 'AC_TO_TAB', payload: { type: 'AC_HIGHLIGHT_TARGET', target: t } },
        (res) => {
          void chrome.runtime.lastError;
          if (!res || !res.ok) showError(formatTabError(res, 'Tlačítko nebylo nalezeno.'));
        }
      );
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-icon-btn del';
    delBtn.title = 'Odebrat';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', async () => {
      profile.targets = profile.targets.filter((x) => x.id !== t.id);
      await save();
      render();
    });

    actions.append(msWrap, locateBtn, renameBtn, delBtn);
    row.append(num, cb, info, actions);
    list.appendChild(row);
  });
}

// --- Workflow Timeline ---
function renderWorkflow(profile) {
  el('wf-cond-toggle').checked = profile.mode === 'conditional';
  const cyclesSel = el('wf-cycles');
  const maxC = String(profile.maxCycles || 0);
  if ([...cyclesSel.options].some((o) => o.value === maxC)) {
    cyclesSel.value = maxC;
  } else {
    const opt = document.createElement('option');
    opt.value = maxC;
    opt.textContent = `${maxC}× za sebou`;
    cyclesSel.appendChild(opt);
    cyclesSel.value = maxC;
  }

  const list = el('workflow-list');
  list.innerHTML = '';

  const targets = profile.targets || [];
  if (!targets.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      'Zatím tu nejsou žádné kroky. Nahraj klikání tlačítkem „● Nahrát kroky“ nebo přidej cíl ze stránky.';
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
    up.title = 'Posunout nahoru';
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
    down.title = 'Posunout dolů';
    down.textContent = '↓';
    down.disabled = i === targets.length - 1;
    down.addEventListener('click', async () => {
      if (i >= targets.length - 1) return;
      const arr = profile.targets;
      [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
      await save();
      render();
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'mini-icon-btn del';
    del.title = 'Odebrat krok';
    del.textContent = '×';
    del.addEventListener('click', async () => {
      profile.targets = profile.targets.filter((x) => x.id !== t.id);
      await save();
      render();
    });

    tools.append(up, down, del);
    head.append(title, tools);

    const controls = document.createElement('div');
    controls.className = 'wf-controls';

    const f1 = document.createElement('div');
    f1.className = 'wf-field';
    const l1 = document.createElement('span');
    l1.textContent = 'Kdy kliknout';
    const condSel = document.createElement('select');
    [
      ['visible', 'Když je viditelné'],
      ['wait_visible', 'Počkat až se objeví'],
      ['text_match', 'Když obsahuje text'],
      ['always', 'Vždy (i skryté)'],
    ].forEach(([val, lbl]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      if (t.condition === val) opt.selected = true;
      condSel.appendChild(opt);
    });
    condSel.addEventListener('change', async () => {
      t.condition = condSel.value;
      profile.mode = 'conditional';
      await save();
      render();
    });
    f1.append(l1, condSel);

    const f2 = document.createElement('div');
    f2.className = 'wf-field';
    const l2 = document.createElement('span');
    l2.textContent = 'Když tam není';
    const missSel = document.createElement('select');
    [
      ['skip', 'Přeskočit krok'],
      ['scroll_retry', 'Posunout stránku'],
      ['wait', 'Chvíli počkat'],
    ].forEach(([val, lbl]) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      if (t.onMissing === val) opt.selected = true;
      missSel.appendChild(opt);
    });
    missSel.addEventListener('change', async () => {
      t.onMissing = missSel.value;
      profile.mode = 'conditional';
      await save();
      render();
    });
    f2.append(l2, missSel);

    controls.append(f1, f2);
    card.append(head, controls);

    if (t.condition === 'text_match') {
      const matchInput = document.createElement('input');
      matchInput.type = 'text';
      matchInput.className = 'wf-match-input';
      matchInput.placeholder = 'Napiš text, který musí tlačítko obsahovat…';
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
    ? `Profil „${profile.name}“ automaticky vybrán podle adresy stránky`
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
    txt.textContent = 'Nahrávám';
  } else if (runtime.running && runtime.paused) {
    pill.classList.add('paused');
    txt.textContent = 'Pozastaveno';
  } else if (runtime.running) {
    pill.classList.add('running');
    txt.textContent = 'Klikám';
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

  const enabledTargets = (profile.targets || []).filter((t) => t.enabled);
  el('targets-count').textContent = String(enabledTargets.length);

  // Quickstart vs compact summary on main screen
  const allTargets = profile.targets || [];
  el('quickstart-card').hidden = allTargets.length > 0;
  el('targets-summary-bar').hidden = allTargets.length === 0;
  if (allTargets.length > 0) {
    const names = enabledTargets.slice(0, 2).map((t) => t.label).join(', ');
    const extra = enabledTargets.length > 2 ? ` +${enabledTargets.length - 2}` : '';
    const countText =
      enabledTargets.length === 0
        ? `Cíle jsou vypnuté (${allTargets.length})`
        : enabledTargets.length === 1
        ? `Cíl: ${names}`
        : `${enabledTargets.length} aktivní cíle (${names}${extra})`;
    el('targets-summary-text').textContent = countText;
  }

  document.querySelectorAll('.presets button').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.ms) === profile.intervalMs);
  });

  document.querySelectorAll('.segmented-3 button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === profile.mode);
  });

  const hints = {
    sequential: 'Kliká cíle jeden po druhém (1 → 2 → 3).',
    parallel: 'Kliká každý cíl samostatně podle jeho času.',
    conditional: 'Kontroluje podmínky: umí počkat nebo posunout stránku.',
  };
  el('mode-explain').textContent = hints[profile.mode] || hints.sequential;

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

// --- Actions ---
function triggerPick() {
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
}

function triggerRecord() {
  showError('');
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_TOGGLE_RECORD' } },
    (res) => {
      void chrome.runtime.lastError;
      if (!res || !res.ok) {
        showError(formatTabError(res, 'Na této stránce nelze nahrávat kroky.'));
        return;
      }
      runtime = { ...runtime, ...res };
      renderStatusOnly();
      if (res.recording && !isSidePanel) window.close();
    }
  );
}

el('theme-btn').addEventListener('click', async () => {
  cfg.theme = cfg.theme === 'dark' ? 'light' : 'dark';
  await save();
  render();
});

el('sidepanel-btn').addEventListener('click', () => {
  if (chrome.sidePanel && chrome.sidePanel.open && cachedWindowId) {
    chrome.sidePanel
      .open({ windowId: cachedWindowId })
      .then(() => window.close())
      .catch(() => {
        chrome.runtime.sendMessage({ type: 'AC_OPEN_SIDEPANEL' }, (res) => {
          void chrome.runtime.lastError;
          if (res && res.ok) window.close();
          else showError('Boční panel se nepodařilo otevřít.');
        });
      });
    return;
  }
  chrome.runtime.sendMessage({ type: 'AC_OPEN_SIDEPANEL' }, (res) => {
    void chrome.runtime.lastError;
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
      void chrome.runtime.lastError;
      if (res && res.ok) {
        runtime = { ...runtime, ...res };
        renderStatusOnly();
      } else {
        showError(formatTabError(res, 'Na této stránce nelze zobrazit Mini-HUD.'));
      }
    }
  );
});

// Main tab quickstart / summary buttons
el('qs-pick-btn').addEventListener('click', triggerPick);
el('qs-record-btn').addEventListener('click', triggerRecord);
el('quick-pick-btn').addEventListener('click', triggerPick);
el('quick-edit-btn').addEventListener('click', () => switchTab('targets'));

// Targets tab
el('picker-btn').addEventListener('click', triggerPick);
el('clear-targets-btn').addEventListener('click', async () => {
  getProfile().targets = [];
  await save();
  render();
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
    showError('Zadej CSS selektor (např. #tlacitko).');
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
el('wf-cond-toggle').addEventListener('change', async (e) => {
  getProfile().mode = e.target.checked ? 'conditional' : 'sequential';
  await save();
  render();
});

el('wf-cycles').addEventListener('change', async (e) => {
  getProfile().maxCycles = S.clampNumber(e.target.value, 0, 100000, 0);
  await save();
  render();
});

el('wf-record-btn').addEventListener('click', triggerRecord);
el('wf-pick-btn').addEventListener('click', triggerPick);

// Profiles & Settings
el('profile-select').addEventListener('change', async (e) => {
  cfg.activeProfileId = e.target.value;
  // Only pause auto-match if a different URL profile was actively matching this page
  const matched = cfg.profiles.find(
    (p) => p.urlPattern && S.matchUrlPattern(activeUrl, p.urlPattern)
  );
  if (matched && matched.id !== cfg.activeProfileId) {
    cfg.autoMatchUrl = false;
  }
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
  a.download = `auto-clicker-zaloha-${new Date().toISOString().slice(0, 10)}.json`;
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
    showError('Soubor zálohy není platný JSON.');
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
        showError('Nejdřív vyber alespoň jedno tlačítko, na které se má klikat.');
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
        if (res.windowId) cachedWindowId = res.windowId;
        const nextUrl = res.tabUrl || res.pageUrl || '';
        if (nextUrl && nextUrl !== activeUrl) {
          activeUrl = nextUrl;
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

  if (chrome.windows && chrome.windows.getCurrent) {
    chrome.windows.getCurrent((w) => {
      void chrome.runtime.lastError;
      if (w && w.id) cachedWindowId = w.id;
    });
  }

  chrome.runtime.sendMessage({ type: 'AC_ACTIVE_TAB_INFO' }, (info) => {
    void chrome.runtime.lastError;
    if (info) {
      if (info.windowId) cachedWindowId = info.windowId;
      if (info.url && info.url !== activeUrl) {
        activeUrl = info.url;
        render();
      }
    }
    pollStatus();
  });

  setInterval(pollStatus, 450);
}

init();
