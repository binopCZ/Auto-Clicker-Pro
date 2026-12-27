let cfg = {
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
let running = false;
let totalClicks = 0;

const el = (id) => document.getElementById(id);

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

function render() {
  document.documentElement.setAttribute('data-theme', cfg.theme || 'dark');
  el('interval-input').value = cfg.intervalMs;
  el('interval-readout').textContent = cfg.intervalMs + ' ms';
  el('cps-value').textContent =
    (1000 / Math.max(20, cfg.intervalMs)).toFixed(1).replace('.', ',') + ' / s';
  el('clicks-value').textContent = String(totalClicks);
  el('jitter-range').value = cfg.jitterMs;
  el('jitter-readout').textContent = '±' + cfg.jitterMs + ' ms';
  el('btn-type').value = cfg.button;
  el('max-clicks').value = cfg.maxClicks;
  el('ripple-toggle').checked = Boolean(cfg.showRipple);
  el('sound-toggle').checked = Boolean(cfg.soundEnabled);
  el('targets-count').textContent = (cfg.targets || []).filter((t) => t.enabled).length;

  document.querySelectorAll('.segmented button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === cfg.mode);
  });

  const list = el('target-list');
  list.innerHTML = '';
  if (!cfg.targets || !cfg.targets.length) {
    const empty = document.createElement('div');
    empty.style.cssText =
      'text-align:center;font-size:12px;color:var(--muted);padding:18px 8px;';
    empty.textContent = 'Zatím žádné cíle. Klikni na tlačítko níže.';
    list.appendChild(empty);
  } else {
    cfg.targets.forEach((t, i) => {
      const row = document.createElement('div');
      row.className = 'target-row';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(t.enabled);
      cb.style.accentColor = 'var(--accent)';
      cb.addEventListener('change', async () => {
        t.enabled = cb.checked;
        await save();
        render();
      });

      const info = document.createElement('div');
      info.className = 'target-info';
      const name = document.createElement('div');
      name.className = 'target-name';
      name.textContent = `${i + 1}. ${t.label}`;
      const sel = document.createElement('div');
      sel.className = 'target-sel';
      sel.textContent = t.selector;
      sel.title = t.selector;
      info.append(name, sel);

      const msInput = document.createElement('input');
      msInput.type = 'number';
      msInput.className = 'target-ms';
      msInput.min = 20;
      msInput.max = 10000;
      msInput.value = t.intervalMs || cfg.intervalMs;
      msInput.title = 'Interval pro paralelní režim (ms)';
      msInput.addEventListener('change', async () => {
        t.intervalMs = Math.max(20, Math.min(10000, Number(msInput.value) || 100));
        await save();
      });

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'target-del';
      del.title = 'Odebrat';
      del.textContent = '×';
      del.addEventListener('click', async () => {
        cfg.targets = cfg.targets.filter((x) => x.id !== t.id);
        await save();
        render();
      });

      row.append(cb, info, msInput, del);
      list.appendChild(row);
    });
  }

  el('status-line').textContent = running ? 'Aktivní klikání' : 'Připraveno';
  el('status-line').classList.toggle('running', running);
  el('toggle-btn').textContent = running ? 'Zastavit' : 'Spustit';
  el('toggle-btn').classList.toggle('running', running);
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    tab.classList.add('active');
    el('panel-' + tab.dataset.tab).classList.add('active');
  });
});

el('theme-btn').addEventListener('click', async () => {
  cfg.theme = cfg.theme === 'dark' ? 'light' : 'dark';
  await save();
  render();
});

el('interval-input').addEventListener('input', async (e) => {
  cfg.intervalMs = Math.max(20, Math.min(10000, Number(e.target.value) || 100));
  await save();
  render();
});

document.querySelectorAll('.presets button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    cfg.intervalMs = Number(btn.dataset.ms);
    await save();
    render();
  });
});

el('jitter-range').addEventListener('input', async (e) => {
  cfg.jitterMs = Number(e.target.value) || 0;
  await save();
  render();
});

document.querySelectorAll('.segmented button').forEach((btn) => {
  btn.addEventListener('click', async () => {
    cfg.mode = btn.dataset.mode;
    await save();
    render();
  });
});

el('btn-type').addEventListener('change', async (e) => {
  cfg.button = e.target.value;
  await save();
});

el('max-clicks').addEventListener('input', async (e) => {
  cfg.maxClicks = Math.max(0, Number(e.target.value) || 0);
  await save();
});

el('ripple-toggle').addEventListener('change', async (e) => {
  cfg.showRipple = e.target.checked;
  await save();
});

el('sound-toggle').addEventListener('change', async (e) => {
  cfg.soundEnabled = e.target.checked;
  await save();
});

el('toggle-btn').addEventListener('click', () => {
  showError('');
  chrome.runtime.sendMessage({ type: 'AC_TO_TAB', payload: { type: 'AC_TOGGLE' } }, (res) => {
    if (!res || res.error === 'restricted') {
      showError('Na této systémové stránce nelze klikat.');
      return;
    }
    if (res.error === 'no-targets') {
      showError('Nejdřív přidej alespoň jeden aktivní cíl.');
      document.querySelector('.tab[data-tab="targets"]').click();
      return;
    }
    running = Boolean(res.running);
    totalClicks = res.totalClicks || 0;
    render();
  });
});

el('picker-btn').addEventListener('click', () => {
  showError('');
  chrome.runtime.sendMessage(
    { type: 'AC_TO_TAB', payload: { type: 'AC_START_PICKER' } },
    (res) => {
      if (!res || res.error === 'restricted') {
        showError('Na této stránce nelze vybírat prvky.');
        return;
      }
      window.close();
    }
  );
});

function pollStatus() {
  chrome.runtime.sendMessage({ type: 'AC_TO_TAB', payload: { type: 'AC_STATUS' } }, (res) => {
    if (res && typeof res.running === 'boolean') {
      running = res.running;
      totalClicks = res.totalClicks || 0;
      el('clicks-value').textContent = String(totalClicks);
      el('status-line').textContent = running ? 'Aktivní klikání' : 'Připraveno';
      el('status-line').classList.toggle('running', running);
      el('toggle-btn').textContent = running ? 'Zastavit' : 'Spustit';
      el('toggle-btn').classList.toggle('running', running);
    }
  });
}

async function init() {
  const store = await chrome.storage.local.get(['acConfig']);
  if (store.acConfig) cfg = { ...cfg, ...store.acConfig };
  render();
  pollStatus();
  setInterval(pollStatus, 400);
}

init();
