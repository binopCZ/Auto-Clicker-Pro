/* Auto Clicker v4.2.0 — Popup & Side Panel Controller */
const S = globalThis.ACShared;
const I18N = globalThis.ACI18n;

let cfg = S.createDefaultConfig();
let lastSavedJson = '';
let activeUrl = '';
let cachedWindowId = null;
let matchedByUrl = false;
let editingTargetId = null;
let confirmTimers = { targets: null, profile: null };
let runtime = {
  running: false,
  paused: false,
  recording: false,
  pickerActive: false,
  hudVisible: false,
  totalClicks: 0,
  cps: 0,
  driftMs: 0,
  healTotal: 0,
  activeStepIndex: -1,
  activeAction: '',
  countdownLeft: 0,
  sparkline: [],
};

const el = (id) => document.getElementById(id);
const curLang = () => (I18N ? I18N.normLang(cfg.lang) : 'en');
const tr = (key, vars = null) => (I18N ? I18N.t(curLang(), key, vars) : key);
const trp = (n, k1, kf, km, vars = {}) =>
  I18N ? I18N.tp(curLang(), n, k1, kf, km, vars) : String(n);

const isSidePanel = new URLSearchParams(location.search).get('view') === 'sidepanel';
if (isSidePanel) {
  document.body.classList.add('sidepanel');
  const spBtn = el('sidepanel-btn');
  if (spBtn) spBtn.style.display = 'none';
}

function getProfile() {
  return S.resolveActiveProfile(cfg, activeUrl).profile;
}

let saveQueue = Promise.resolve();
let saveInFlight = 0;
const recentSelfWrites = [];

async function save() {
  const snapshot = JSON.parse(JSON.stringify(cfg));
  const json = JSON.stringify(snapshot);
  if (json === lastSavedJson && saveInFlight === 0) return saveQueue;
  lastSavedJson = json;
  recentSelfWrites.push(json);
  if (recentSelfWrites.length > 20) recentSelfWrites.shift();
  saveInFlight += 1;
  saveQueue = saveQueue
    .then(() => chrome.storage.local.set({ acConfig: snapshot }))
    .finally(() => {
      saveInFlight = Math.max(0, saveInFlight - 1);
    });
  return saveQueue;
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
  if (!res) return fallback || tr('errConnectFallback');
  if (res.error === 'restricted') return tr('errRestricted');
  if (res.error === 'file-restricted') return tr('errFileRestricted');
  if (res.error === 'no-tab') return tr('errNoTab');
  if (res.error === 'inject-failed') return tr('errInjectFailed');
  if (res.error === 'active-tab-required') return tr('errActiveTabRequired');
  return fallback || tr('errActionFailed');
}

function resetTwoTapButton(btn, key, originalLabel) {
  if (confirmTimers[key]) {
    clearTimeout(confirmTimers[key]);
    confirmTimers[key] = null;
  }
  btn.classList.remove('confirming');
  btn.textContent = originalLabel;
}

function applyStaticTranslations() {
  const lang = curLang();
  document.documentElement.lang = lang;
  document.title = tr('appTitle');

  document.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = tr(node.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((node) => {
    node.title = tr(node.dataset.i18nTitle);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
    node.placeholder = tr(node.dataset.i18nPlaceholder);
  });
  document.querySelectorAll('.presets button[data-cps]').forEach((b) => {
    b.title = tr('presetTitle', { cps: b.dataset.cps });
  });

  ['3', '5', '10'].forEach((n) => {
    const cyOpt = el('cycles-select')?.querySelector(`option[value="${n}"]`);
    if (cyOpt) cyOpt.textContent = tr('cyclesN', { n });
    const cdOpt = el('countdown-select')?.querySelector(`option[value="${n}"]`);
    if (cdOpt) cdOpt.textContent = tr('countdownN', { n });
  });
}

// --- SVG Sparkline & Gaussian Bell Curve ---
function renderSparkline() {
  const line = el('spark-line');
  const area = el('spark-area');
  const dot = el('spark-dot');
  const W = 320;
  const H = 44;
  const padX = 4;
  const padY = 6;

  let pts =
    runtime.sparkline && runtime.sparkline.length > 1
      ? runtime.sparkline.slice(-26)
      : [];

  if (!pts.length) {
    const p = getProfile();
    const targetCps = Math.round((1000 / Math.max(10, p.intervalMs)) * 10) / 10;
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

function buttonTypeLabel(btn) {
  if (btn === 'left') return tr('btnLeft');
  if (btn === 'double') return tr('btnDouble');
  if (btn === 'right') return tr('btnRight');
  if (btn === 'middle') return tr('btnMiddle');
  return tr('btnDefault');
}

function renderTargetMeta(metaRow, target, profile) {
  metaRow.innerHTML = '';

  const btn = target.button || 'default';
  if (btn !== 'default') {
    const btnBadge = document.createElement('span');
    btnBadge.className = 'friendly-badge cyan';
    btnBadge.textContent = buttonTypeLabel(btn);
    metaRow.appendChild(btnBadge);
  }

  const timeBadge = document.createElement('span');
  timeBadge.className = 'friendly-badge' + (target.useCustomInterval ? ' accent' : '');
  timeBadge.textContent = target.useCustomInterval
    ? tr('metaCustomTime', { ms: target.intervalMs })
    : tr('metaMainTime', { ms: profile.intervalMs });
  metaRow.appendChild(timeBadge);

  if (target.inShadow) {
    const shBadge = document.createElement('span');
    shBadge.className = 'friendly-badge cyan';
    shBadge.textContent = tr('metaShadow');
    metaRow.appendChild(shBadge);
  }

  const fbCount = (target.fallbacks || []).length;
  if (fbCount > 0) {
    const fbBadge = document.createElement('span');
    fbBadge.className = 'friendly-badge';
    fbBadge.textContent = trp(fbCount, 'metaBackupOne', 'metaBackupFew', 'metaBackupMany');
    fbBadge.title = tr('metaBackupTitle');
    metaRow.appendChild(fbBadge);
  }
}

// --- Targets List ---
function renderTargets(profile) {
  const list = el('target-list');
  list.innerHTML = '';

  const targets = profile.targets || [];
  if (editingTargetId && !targets.some((t) => t.id === editingTargetId)) {
    editingTargetId = null;
  }

  const stability = S.getOverallStability(targets);
  const badge = el('stability-badge');
  const labelWord =
    stability >= 85
      ? tr('stabilityGood')
      : stability >= 65
      ? tr('stabilityMid')
      : tr('stabilityLow');
  badge.textContent = `${labelWord} · ${stability} %`;
  badge.classList.toggle('warn', stability < 70);

  const clearBtn = el('clear-targets-btn');
  clearBtn.hidden = targets.length < 2;
  if (clearBtn.hidden) resetTwoTapButton(clearBtn, 'targets', tr('clearAll'));

  if (!targets.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = tr('emptyTargets');
    list.appendChild(empty);
    return;
  }

  targets.forEach((t, i) => {
    const isEditing = editingTargetId === t.id;
    const isActiveStep = runtime.running && runtime.activeStepIndex === i;

    const card = document.createElement('div');
    card.className =
      'target-card' +
      (t.enabled ? '' : ' disabled') +
      (isEditing ? ' editing' : '') +
      (isActiveStep ? ' active-step' : '');
    card.dataset.targetId = t.id;
    card.dataset.targetIndex = String(i);
    card.draggable = true;
    card.title = 'Drag to change target order';
    card.addEventListener('dragstart', (e) => {
      const interactive = e.target && e.target.closest
        ? e.target.closest('button, input, select, textarea, a')
        : null;
      if (interactive) {
        e.preventDefault();
        return;
      }
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', t.id);
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      list.querySelectorAll('.target-card').forEach((node) => node.classList.remove('drag-over'));
    });
    card.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      card.classList.add('drag-over');
    });
    card.addEventListener('dragleave', (e) => {
      if (!card.contains(e.relatedTarget)) card.classList.remove('drag-over');
    });
    card.addEventListener('drop', async (e) => {
      e.preventDefault();
      card.classList.remove('drag-over');
      const draggedId = e.dataTransfer.getData('text/plain');
      const from = profile.targets.findIndex((item) => item.id === draggedId);
      const to = profile.targets.findIndex((item) => item.id === t.id);
      if (from < 0 || to < 0 || from === to) return;
      const [moved] = profile.targets.splice(from, 1);
      profile.targets.splice(to, 0, moved);
      await save();
      render();
    });

    const mainRow = document.createElement('div');
    mainRow.className = 'target-row-main';

    const num = document.createElement('span');
    num.className = 'step-badge' + (i % 3 === 1 ? ' cyan' : i % 3 === 2 ? ' amber' : '');
    num.textContent = String(i + 1);

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(t.enabled);
    cb.style.accentColor = 'var(--accent)';
    cb.title = tr('toggleTargetTitle');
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
    name.title = isEditing ? tr('closeEditTitle') : tr('openEditTitle');
    name.addEventListener('click', () => {
      editingTargetId = isEditing ? null : t.id;
      render();
      if (!isEditing) {
        const inp = list.querySelector(`[data-target-id="${t.id}"] .editor-name-input`);
        if (inp) {
          inp.focus();
          inp.select();
        }
      }
    });

    const metaRow = document.createElement('div');
    metaRow.className = 'target-meta-row';
    renderTargetMeta(metaRow, t, profile);

    info.append(name, metaRow);

    const actions = document.createElement('div');
    actions.className = 'target-actions';

    const msWrap = document.createElement('div');
    msWrap.className = 'input-suffix mini' + (t.useCustomInterval ? ' custom' : '');
    const msInput = document.createElement('input');
    msInput.type = 'number';
    msInput.min = 10;
    msInput.max = 10000;
    msInput.value = t.useCustomInterval ? t.intervalMs : profile.intervalMs;
    msInput.title = t.useCustomInterval ? tr('delayCustomTitle') : tr('delayMainTitle');

    let editorDelayInput = null;
    let editorResetBtn = null;

    msInput.addEventListener('input', async () => {
      const raw = msInput.value.trim();
      if (raw === '') return;
      const val = Number(raw);
      if (Number.isFinite(val) && val >= 10 && val <= 10000) {
        t.intervalMs = Math.round(val);
        t.useCustomInterval = t.intervalMs !== profile.intervalMs;
        msWrap.classList.toggle('custom', t.useCustomInterval);
        if (editorDelayInput && document.activeElement !== editorDelayInput) {
          editorDelayInput.value = t.intervalMs;
        }
        if (editorResetBtn) editorResetBtn.hidden = !t.useCustomInterval;
        renderTargetMeta(metaRow, t, profile);
        await save();
      }
    });

    msInput.addEventListener('change', async () => {
      if (msInput.value.trim() === '') {
        t.useCustomInterval = false;
        t.intervalMs = profile.intervalMs;
      } else {
        const val = S.clampNumber(msInput.value, 10, 10000, profile.intervalMs);
        t.intervalMs = val;
        t.useCustomInterval = val !== profile.intervalMs;
      }
      await save();
      render();
    });

    const msUnit = document.createElement('span');
    msUnit.textContent = 'ms';
    msWrap.append(msInput, msUnit);

    const locateBtn = document.createElement('button');
    locateBtn.type = 'button';
    locateBtn.className = 'mini-icon-btn';
    locateBtn.title = tr('locateTitle');
    locateBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
    locateBtn.addEventListener('click', () => {
      showError('');
      chrome.runtime.sendMessage(
        { type: 'AC_TO_TAB', payload: { type: 'AC_HIGHLIGHT_TARGET', target: t } },
        (res) => {
          void chrome.runtime.lastError;
          if (!res || !res.ok) showError(formatTabError(res, tr('errLocate')));
        }
      );
    });

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'mini-icon-btn' + (isEditing ? ' active' : '');
    editBtn.title = isEditing ? tr('closeEditTitle') : tr('editBtnTitle');
    editBtn.textContent = '✎';
    editBtn.addEventListener('click', () => {
      editingTargetId = isEditing ? null : t.id;
      render();
      if (!isEditing) {
        const inp = list.querySelector(`[data-target-id="${t.id}"] .editor-name-input`);
        if (inp) {
          inp.focus();
          inp.select();
        }
      }
    });

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'mini-icon-btn del';
    delBtn.title = tr('delTargetTitle');
    delBtn.textContent = '×';
    delBtn.addEventListener('click', async () => {
      if (editingTargetId === t.id) editingTargetId = null;
      profile.targets = profile.targets.filter((x) => x.id !== t.id);
      await save();
      render();
    });

    actions.append(msWrap, locateBtn, editBtn, delBtn);
    mainRow.append(num, cb, info, actions);
    card.appendChild(mainRow);

    if (isEditing) {
      const editor = document.createElement('div');
      editor.className = 'target-editor';

      // Row 1: Name
      const nameField = document.createElement('div');
      nameField.className = 'editor-field';
      const nameLbl = document.createElement('label');
      nameLbl.textContent = tr('editorNameLabel');
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.className = 'editor-name-input';
      nameInput.maxLength = 48;
      nameInput.placeholder = tr('editorNamePlaceholder');
      nameInput.value = t.label;

      nameInput.addEventListener('input', async () => {
        const clean = nameInput.value.trim().slice(0, 48);
        t.label = clean || tr('fallbackTargetName');
        name.textContent = clean ? t.label : tr('unnamedTarget');
        await save();
      });
      nameInput.addEventListener('change', async () => {
        if (!nameInput.value.trim()) {
          t.label = tr('fallbackTargetName');
          nameInput.value = t.label;
          name.textContent = t.label;
          await save();
        }
      });
      nameInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          editingTargetId = null;
          render();
        }
      });
      nameField.append(nameLbl, nameInput);

      // Row 2: Delay + Button Type
      const grid = document.createElement('div');
      grid.className = 'editor-grid';

      const delayField = document.createElement('div');
      delayField.className = 'editor-field';
      const delayLbl = document.createElement('label');
      delayLbl.textContent = tr('editorDelayLabel');
      const delayWrap = document.createElement('div');
      delayWrap.className = 'editor-delay-wrap';

      editorDelayInput = document.createElement('input');
      editorDelayInput.type = 'number';
      editorDelayInput.className = 'editor-delay-input';
      editorDelayInput.min = 10;
      editorDelayInput.max = 10000;
      editorDelayInput.value = t.useCustomInterval ? t.intervalMs : profile.intervalMs;

      editorResetBtn = document.createElement('button');
      editorResetBtn.type = 'button';
      editorResetBtn.className = 'editor-reset-btn';
      editorResetBtn.textContent = tr('editorDefaultBtn');
      editorResetBtn.title = tr('editorDefaultTitle');
      editorResetBtn.hidden = !t.useCustomInterval;

      editorDelayInput.addEventListener('input', async () => {
        const raw = editorDelayInput.value.trim();
        if (raw === '') return;
        const val = Number(raw);
        if (Number.isFinite(val) && val >= 10 && val <= 10000) {
          t.intervalMs = Math.round(val);
          t.useCustomInterval = t.intervalMs !== profile.intervalMs;
          msInput.value = t.intervalMs;
          msWrap.classList.toggle('custom', t.useCustomInterval);
          editorResetBtn.hidden = !t.useCustomInterval;
          renderTargetMeta(metaRow, t, profile);
          await save();
        }
      });

      editorDelayInput.addEventListener('change', async () => {
        if (editorDelayInput.value.trim() === '') {
          t.useCustomInterval = false;
          t.intervalMs = profile.intervalMs;
        } else {
          const val = S.clampNumber(editorDelayInput.value, 10, 10000, profile.intervalMs);
          t.intervalMs = val;
          t.useCustomInterval = val !== profile.intervalMs;
        }
        editorDelayInput.value = t.useCustomInterval ? t.intervalMs : profile.intervalMs;
        msInput.value = editorDelayInput.value;
        msWrap.classList.toggle('custom', t.useCustomInterval);
        editorResetBtn.hidden = !t.useCustomInterval;
        renderTargetMeta(metaRow, t, profile);
        await save();
      });

      editorResetBtn.addEventListener('click', async () => {
        t.useCustomInterval = false;
        t.intervalMs = profile.intervalMs;
        editorDelayInput.value = profile.intervalMs;
        msInput.value = profile.intervalMs;
        msWrap.classList.remove('custom');
        editorResetBtn.hidden = true;
        renderTargetMeta(metaRow, t, profile);
        await save();
      });

      delayWrap.append(editorDelayInput, editorResetBtn);
      delayField.append(delayLbl, delayWrap);

      const btnField = document.createElement('div');
      btnField.className = 'editor-field';
      const btnLbl = document.createElement('label');
      btnLbl.textContent = tr('editorButtonLabel');
      const btnSel = document.createElement('select');
      btnSel.className = 'editor-button-select';
      ['default', 'left', 'double', 'right', 'middle'].forEach((val) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = buttonTypeLabel(val);
        if ((t.button || 'default') === val) opt.selected = true;
        btnSel.appendChild(opt);
      });
      btnSel.addEventListener('change', async () => {
        t.button = btnSel.value;
        renderTargetMeta(metaRow, t, profile);
        await save();
      });
      btnField.append(btnLbl, btnSel);

      grid.append(delayField, btnField);

      // Row 3: Reorder, Duplicate, Test Click, Replace on Page, Done
      const actBar = document.createElement('div');
      actBar.className = 'editor-actions';

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'editor-act-btn';
      upBtn.title = tr('moveUpTitle');
      upBtn.textContent = '↑';
      upBtn.disabled = i === 0;
      upBtn.addEventListener('click', async () => {
        if (i === 0) return;
        const arr = profile.targets;
        [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]];
        await save();
        render();
      });

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'editor-act-btn';
      downBtn.title = tr('moveDownTitle');
      downBtn.textContent = '↓';
      downBtn.disabled = i === targets.length - 1;
      downBtn.addEventListener('click', async () => {
        if (i >= targets.length - 1) return;
        const arr = profile.targets;
        [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]];
        await save();
        render();
      });

      const dupBtn = document.createElement('button');
      dupBtn.type = 'button';
      dupBtn.className = 'editor-act-btn';
      dupBtn.title = tr('dupBtnTitle');
      dupBtn.textContent = tr('dupBtn');
      dupBtn.addEventListener('click', async () => {
        const copy = S.normalizeTarget({
          ...t,
          id: undefined,
          label: `${t.label} ${tr('copySuffix')}`.slice(0, 48),
        });
        profile.targets.splice(i + 1, 0, copy);
        editingTargetId = copy.id;
        await save();
        render();
      });

      const testBtn = document.createElement('button');
      testBtn.type = 'button';
      testBtn.className = 'editor-act-btn cyan';
      testBtn.title = tr('testClickTitle');
      testBtn.textContent = tr('testClickBtn');
      testBtn.addEventListener('click', () => {
        showError('');
        chrome.runtime.sendMessage(
          { type: 'AC_TO_TAB', payload: { type: 'AC_TEST_CLICK', target: t } },
          (res) => {
            void chrome.runtime.lastError;
            if (!res || !res.ok || !res.clicked) {
              showError(formatTabError(res, tr('errTestClick')));
              return;
            }
            const prev = testBtn.textContent;
            testBtn.textContent = tr('testClickDone');
            setTimeout(() => {
              if (testBtn.isConnected) testBtn.textContent = prev;
            }, 1400);
          }
        );
      });

      const replaceBtn = document.createElement('button');
      replaceBtn.type = 'button';
      replaceBtn.className = 'editor-act-btn';
      replaceBtn.title = tr('replaceBtnTitle');
      replaceBtn.textContent = tr('replaceBtn');
      replaceBtn.addEventListener('click', () => {
        triggerPick({ replaceTargetId: t.id, replaceLabel: t.label });
      });

      const doneBtn = document.createElement('button');
      doneBtn.type = 'button';
      doneBtn.className = 'editor-act-btn done';
      doneBtn.title = tr('doneBtnTitle');
      doneBtn.textContent = tr('doneBtn');
      doneBtn.addEventListener('click', () => {
        editingTargetId = null;
        render();
      });

      actBar.append(upBtn, downBtn, dupBtn, testBtn, replaceBtn, doneBtn);
      editor.append(nameField, grid, actBar);
      card.appendChild(editor);
    }

    list.appendChild(card);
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

  if (document.activeElement !== el('profile-name')) {
    el('profile-name').value = profile.name;
  }
  if (document.activeElement !== el('profile-url')) {
    el('profile-url').value = profile.urlPattern || '';
  }
  el('auto-match-toggle').checked = Boolean(cfg.autoMatchUrl);

  const chip = el('profile-chip');
  el('profile-chip-name').textContent = profile.name;
  chip.classList.toggle('matched', matchedByUrl);
  chip.title = matchedByUrl
    ? tr('profileChipMatched', { name: profile.name })
    : tr('profileChipActive', { name: profile.name });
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

  pill.classList.remove('running', 'paused', 'recording', 'picking', 'countdown');
  logo.classList.toggle('running', runtime.running && !runtime.paused && runtime.activeAction !== 'countdown');
  recBtn.classList.toggle('recording', runtime.recording);

  const isCountdown = runtime.running && runtime.activeAction === 'countdown';

  if (runtime.recording) {
    pill.classList.add('recording');
    txt.textContent = tr('statusRecording');
  } else if (runtime.pickerActive) {
    pill.classList.add('picking');
    txt.textContent = tr('statusPicking');
  } else if (isCountdown) {
    pill.classList.add('countdown');
    txt.textContent = tr('statusCountdown', { s: runtime.countdownLeft || 1 });
  } else if (runtime.running && runtime.paused) {
    pill.classList.add('paused');
    txt.textContent = tr('statusPaused');
  } else if (runtime.running) {
    pill.classList.add('running');
    txt.textContent = tr('statusRunning');
  } else {
    txt.textContent = tr('statusReady');
  }

  const profile = getProfile();
  const displayCps =
    runtime.running && !isCountdown
      ? Number(runtime.cps || 0).toFixed(1)
      : (1000 / Math.max(10, profile.intervalMs)).toFixed(1);
  el('cps-value').textContent = displayCps;
  el('clicks-value').textContent = S.formatNumber(runtime.totalClicks || 0);
  el('drift-value').textContent = Number(runtime.driftMs || 0).toFixed(1);

  btn.classList.toggle('running', runtime.running);
  toggleLbl.textContent = isCountdown
    ? tr('cancelCountdownBtn')
    : runtime.running
    ? tr('stopBtn')
    : tr('startBtn');
  toggleKbd.textContent = 'Alt+Shift+S';

  pauseBtn.hidden = !runtime.running || isCountdown;
  pauseBtn.classList.toggle('paused', runtime.paused);
  pauseBtn.innerHTML = runtime.paused
    ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M7 5l12 7-12 7V5z"/></svg>'
    : '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';

  el('hud-toggle-btn').classList.toggle('active', Boolean(runtime.hudVisible));
  renderSparkline();
}

function setSelectOrAddOption(sel, valueStr, formatLabel) {
  if ([...sel.options].some((o) => o.value === valueStr)) {
    sel.value = valueStr;
  } else {
    const opt = document.createElement('option');
    opt.value = valueStr;
    opt.textContent = formatLabel(valueStr);
    sel.appendChild(opt);
    sel.value = valueStr;
  }
}

function render() {
  document.documentElement.setAttribute('data-theme', cfg.theme || 'dark');
  applyStaticTranslations();
  el('lang-select').value = curLang();

  const resolved = S.resolveActiveProfile(cfg, activeUrl);
  const profile = resolved.profile;
  matchedByUrl = resolved.matchedByUrl;

  if (document.activeElement !== el('interval-input')) {
    el('interval-input').value = profile.intervalMs;
  }
  el('jitter-range').value = profile.jitterMs;
  el('jitter-readout').textContent = `±${profile.jitterMs} ms`;
  el('btn-type').value = profile.button;
  el('jitter-type').value = profile.jitterType;
  if (document.activeElement !== el('max-clicks')) {
    el('max-clicks').value = profile.maxClicks;
  }
  if (document.activeElement !== el('max-duration')) {
    el('max-duration').value = profile.maxDurationSec;
  }
  el('stop-on-move-toggle').checked = Boolean(profile.stopOnMove);
  el('stop-on-esc-toggle').checked = profile.stopOnEsc !== false;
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
        ? tr('summaryDisabled', { count: allTargets.length })
        : enabledTargets.length === 1
        ? tr('summarySingle', { names })
        : trp(enabledTargets.length, 'summaryMultiOne', 'summaryMultiFew', 'summaryMultiMany', {
            names,
            extra,
          });
    el('targets-summary-text').textContent = countText;
  }

  document.querySelectorAll('.presets button').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.ms) === profile.intervalMs);
  });

  document.querySelectorAll('.segmented-2 button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === profile.mode);
  });

  const cyclesSel = el('cycles-select');
  setSelectOrAddOption(cyclesSel, String(profile.maxCycles || 0), (v) =>
    tr('cyclesN', { n: v })
  );
  const isParallel = profile.mode === 'parallel';
  cyclesSel.disabled = isParallel;
  el('cycles-field').classList.toggle('dimmed', isParallel);

  const cdSel = el('countdown-select');
  setSelectOrAddOption(cdSel, String(profile.countdownSec || 0), (v) =>
    tr('countdownN', { n: v })
  );

  el('mode-explain').textContent = isParallel
    ? tr('modeParExplain')
    : tr('modeSeqExplain');

  renderBellCurve(profile.jitterMs, profile.jitterType);
  renderTargets(profile);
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
function triggerPick(options = {}) {
  showError('');
  const payload = { type: 'AC_START_PICKER', showHudOnFinish: !isSidePanel };
  if (options && typeof options === 'object' && options.replaceTargetId) {
    payload.replaceTargetId = options.replaceTargetId;
    payload.replaceLabel = options.replaceLabel || '';
  }
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload },
    (res) => {
      void chrome.runtime.lastError;
      if (!res || !res.ok) {
        showError(formatTabError(res, tr('errPick')));
        return;
      }
      runtime = { ...runtime, ...res };
      renderStatusOnly();
      if (!isSidePanel) window.close();
    }
  );
}

function triggerRecord() {
  showError('');
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_TOGGLE_RECORD', showHudOnFinish: !isSidePanel } },
    (res) => {
      void chrome.runtime.lastError;
      if (!res || !res.ok) {
        showError(formatTabError(res, tr('errRecord')));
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
          else showError(tr('errSidepanelOpen'));
        });
      });
    return;
  }
  chrome.runtime.sendMessage({ type: 'AC_OPEN_SIDEPANEL' }, (res) => {
    void chrome.runtime.lastError;
    if (res && res.ok) window.close();
    else showError(tr('errSidepanelUnsupported'));
  });
});

// Delay input: avoid clobbering while typing; clamp cleanly on change/blur
el('interval-input').addEventListener('input', async (e) => {
  const n = Number(e.target.value);
  if (Number.isFinite(n) && n >= 10 && n <= 10000) {
    getProfile().intervalMs = Math.round(n);
    await save();
    document.querySelectorAll('.presets button').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.ms) === getProfile().intervalMs);
    });
    renderStatusOnly();
  }
});

el('interval-input').addEventListener('change', async (e) => {
  const p = getProfile();
  p.intervalMs = S.clampNumber(e.target.value, 10, 10000, 50);
  e.target.value = p.intervalMs;
  await save();
  render();
});

document.querySelectorAll('.presets button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    getProfile().intervalMs = Number(btn.dataset.ms);
    if (btn.dataset.jitter !== undefined) {
      getProfile().jitterMs = Number(btn.dataset.jitter);
    }
    await save();
    render();
  });
});

el('jitter-range').addEventListener('input', async (e) => {
  getProfile().jitterMs = Number(e.target.value) || 0;
  await save();
  el('jitter-readout').textContent = `±${getProfile().jitterMs} ms`;
  renderBellCurve(getProfile().jitterMs, getProfile().jitterType);
});

document.querySelectorAll('.segmented-2 button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    getProfile().mode = btn.dataset.mode === 'parallel' ? 'parallel' : 'sequential';
    await save();
    render();
  });
});

el('cycles-select').addEventListener('change', async (e) => {
  getProfile().maxCycles = S.clampNumber(e.target.value, 0, 100000, 0);
  await save();
  render();
});

el('countdown-select').addEventListener('change', async (e) => {
  getProfile().countdownSec = S.clampNumber(e.target.value, 0, 30, 0);
  await save();
  render();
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
        showError(formatTabError(res, tr('errHud')));
      }
    }
  );
});

// Main tab quickstart / summary buttons
el('qs-pick-btn').addEventListener('click', () => triggerPick());
el('qs-record-btn').addEventListener('click', triggerRecord);
el('quick-pick-btn').addEventListener('click', () => triggerPick());
el('quick-edit-btn').addEventListener('click', () => switchTab('targets'));

// Targets tab
el('picker-btn').addEventListener('click', () => triggerPick());
el('targets-record-btn').addEventListener('click', triggerRecord);

el('clear-targets-btn').addEventListener('click', async () => {
  const btn = el('clear-targets-btn');
  if (!btn.classList.contains('confirming')) {
    btn.classList.add('confirming');
    btn.textContent = tr('confirmSure');
    confirmTimers.targets = setTimeout(() => {
      resetTwoTapButton(btn, 'targets', tr('clearAll'));
    }, 3000);
    return;
  }
  resetTwoTapButton(btn, 'targets', tr('clearAll'));
  editingTargetId = null;
  getProfile().targets = [];
  await save();
  render();
});

// Language switcher
el('lang-select').addEventListener('change', async (e) => {
  const nextLang = I18N ? I18N.normLang(e.target.value) : 'en';
  cfg.lang = nextLang;
  if (I18N && cfg.profiles && cfg.profiles[0] && cfg.profiles[0].id === 'default') {
    const defNames = Object.values(I18N.DEFAULT_PROFILE_NAMES);
    if (defNames.includes(cfg.profiles[0].name)) {
      cfg.profiles[0].name = I18N.DEFAULT_PROFILE_NAMES[nextLang] || 'Default';
    }
  }
  await save();
  render();
});

// Profiles & Settings
el('profile-select').addEventListener('change', async (e) => {
  cfg.activeProfileId = e.target.value;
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
  getProfile().name = e.target.value.slice(0, 32) || tr('profDefaultName');
  el('profile-chip-name').textContent = getProfile().name;
  await save();
});

el('profile-name').addEventListener('change', () => renderProfiles(getProfile()));

el('profile-url').addEventListener('input', async (e) => {
  getProfile().urlPattern = e.target.value.trim();
  await save();
});

el('profile-url').addEventListener('change', () => renderProfiles(getProfile()));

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
    name: tr('profNewName', { n: cfg.profiles.length + 1 }),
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
    name: `${cur.name} ${tr('copySuffix')}`.slice(0, 32),
  });
  cfg.profiles.push(copy);
  cfg.activeProfileId = copy.id;
  await save();
  render();
});

el('prof-del-btn').addEventListener('click', async () => {
  if (cfg.profiles.length <= 1) return;
  const btn = el('prof-del-btn');
  if (!btn.classList.contains('confirming')) {
    btn.classList.add('confirming');
    btn.textContent = tr('confirmSure');
    confirmTimers.profile = setTimeout(() => {
      resetTwoTapButton(btn, 'profile', tr('profDel'));
    }, 3000);
    return;
  }
  resetTwoTapButton(btn, 'profile', tr('profDel'));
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

el('max-clicks').addEventListener('change', async (e) => {
  const p = getProfile();
  p.maxClicks = S.clampNumber(e.target.value, 0, 1000000, 0);
  e.target.value = p.maxClicks;
  await save();
});

el('max-duration').addEventListener('change', async (e) => {
  const p = getProfile();
  p.maxDurationSec = S.clampNumber(e.target.value, 0, 86400, 0);
  e.target.value = p.maxDurationSec;
  await save();
});

el('stop-on-move-toggle').addEventListener('change', async (e) => {
  getProfile().stopOnMove = e.target.checked;
  await save();
});

el('stop-on-esc-toggle').addEventListener('change', async (e) => {
  getProfile().stopOnEsc = e.target.checked;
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
  a.download = `${tr('exportFilename')}-${new Date().toISOString().slice(0, 10)}.json`;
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
    showError(tr('errInvalidJson'));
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
        showError(tr('errNoTargets'));
        switchTab('targets');
        return;
      }
      if (!res || !res.ok) {
        showError(formatTabError(res, tr('errCannotClick')));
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

// Live polling & storage sync (ignores echo of our own saves so focus is never lost)
function pollStatus() {
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_STATUS' } },
    (res) => {
      void chrome.runtime.lastError;
      if (res && typeof res.running === 'boolean') {
        const prevStep = runtime.activeStepIndex;
        const prevRunning = runtime.running;
        runtime = { ...runtime, ...res };
        if (res.windowId) cachedWindowId = res.windowId;
        const nextUrl = res.tabUrl || res.pageUrl || '';
        if (nextUrl && nextUrl !== activeUrl) {
          activeUrl = nextUrl;
          render();
          return;
        }
        renderStatusOnly();
        if (prevStep !== runtime.activeStepIndex || prevRunning !== runtime.running) {
          el('target-list')
            .querySelectorAll('.target-card')
            .forEach((card) => {
              const idx = Number(card.dataset.targetIndex);
              card.classList.toggle(
                'active-step',
                runtime.running && runtime.activeAction !== 'countdown' && runtime.activeStepIndex === idx
              );
            });
        }
      }
    }
  );
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.acConfig && changes.acConfig.newValue) {
    const incomingJson = JSON.stringify(changes.acConfig.newValue);
    const selfIdx = recentSelfWrites.indexOf(incomingJson);
    if (selfIdx !== -1) {
      recentSelfWrites.splice(selfIdx, 1);
      return;
    }
    if (incomingJson === lastSavedJson || saveInFlight > 0) return;
    cfg = S.migrateConfig(changes.acConfig.newValue);
    lastSavedJson = JSON.stringify(cfg);
    const activeInEditor =
      editingTargetId &&
      document.activeElement &&
      document.activeElement.closest('.target-editor');
    if (!activeInEditor) render();
  }
});

async function init() {
  const store = await chrome.storage.local.get(['acConfig']);
  cfg = S.migrateConfig(store.acConfig);
  lastSavedJson = JSON.stringify(cfg);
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
