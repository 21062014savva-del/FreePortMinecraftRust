/* FreePort Launcher — клиентская часть */
(() => {
  'use strict';

  /* ------------------------------ состояние ------------------------------ */

  let S = null;                 // последний /api/state
  let selected = localStorage.getItem('fp.loader') || 'fabric';
  if (selected !== 'fabric' && selected !== 'forge') selected = 'fabric';

  let opActive = false;
  let opKind = null;
  let progress = null;
  let lastError = null;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  const el = {
    accNick: $('accNick'), avatar: $('avatar'), heroNick: $('heroNick'), profileSub: $('profileSub'),
    versionCard: $('versionCard'), versionPopup: $('versionPopup'),
    vIcon: $('vIcon'), vVer: $('vVer'), vLoader: $('vLoader'), vStatus: $('vStatus'),
    vpStateFabric: $('vpStateFabric'), vpStateForge: $('vpStateForge'),
    playBtn: $('playBtn'), playLabel: $('playLabel'), playSub: $('playSub'), playBar: $('playBar'),
    hint: $('hint'), toast: $('toast'),
    consoleDrawer: $('consoleDrawer'), consoleBody: $('consoleBody'),
    inpNick: $('inpNick'), inpRam: $('inpRam'), ramValue: $('ramValue'),
    inpJava: $('inpJava'), javaInfo: $('javaInfo'), inpGameDir: $('inpGameDir'),
  };

  const LOADER_NAMES = { fabric: 'Fabric', forge: 'Forge' };

  const FORGE_ICON = `
    <svg viewBox="0 0 24 24" fill="#fff" width="30" height="30" aria-hidden="true">
      <path d="M2.5 7h13.2c2.9 0 4.6 1.3 4.6 3.3 0 1.3-1 2.3-2.5 2.7 1.2.4 1.9 1.2 1.9 2.3 0 1.5-1.6 2.5-4.2 2.5H9.4l1.9-2H8.4l-2.2 2H3.3l2-3.1H4.2c-1.2 0-2.1-.7-2.1-1.9 0-.9.7-1.6 1.9-1.8H2.5V7z"/>
      <rect x="8.2" y="19.4" width="7.6" height="2" rx="1"/>
    </svg>`;

  function loaderIcon(loader) {
    return loader === 'forge' ? FORGE_ICON : 'F';
  }

  /* ------------------------------ скин и снег ------------------------------ */

  let viewer = null;

  function initViewer() {
    const canvas = $('skinCanvas');
    try {
      viewer = new skinview3d.SkinViewer({
        canvas,
        width: 360,
        height: 470,
        zoom: 0.95,
        pixelRatio: Math.min(2, window.devicePixelRatio || 1),
      });
      viewer.autoRotate = true;
      viewer.autoRotateSpeed = 1.1;
      viewer.animation = new skinview3d.IdleAnimation();
      viewer.loadSkin('/assets/default-skin.png').catch(() => {});
    } catch (e) {
      console.warn('skinview3d недоступен:', e);
    }
    fitViewer();
    window.addEventListener('resize', fitViewer);
  }

  function fitViewer() {
    if (!viewer) return;
    const w = window.innerWidth < 1100 ? 300 : 360;
    const h = window.innerWidth < 1100 ? 400 : 470;
    if (viewer.width !== w || viewer.height !== h) viewer.setSize(w, h);
  }

  async function applySkin(nick) {
    if (viewer) {
      try {
        await viewer.loadSkin(`/api/skin?username=${encodeURIComponent(nick)}`);
      } catch {
        try { await viewer.loadSkin('/assets/default-skin.png'); } catch {}
      }
    }
    // аватарка в шапке
    const img = el.avatar;
    img.onerror = () => {
      img.onerror = null;
      img.src = '/assets/default-skin.png';
    };
    img.src = `/api/skin?username=${encodeURIComponent(nick)}`;
  }

  function initSnow() {
    const c = $('snow');
    const ctx = c.getContext('2d');
    let w = 0, h = 0;
    let flakes = [];
    let stars = [];

    function make() {
      const count = Math.round((w * h) / 16000);
      flakes = Array.from({ length: Math.min(160, count) }, () => ({
        x: Math.random() * w,
        y: Math.random() * h,
        r: 0.7 + Math.random() * 2.1,
        vy: 0.25 + Math.random() * 0.75,
        sway: Math.random() * Math.PI * 2,
        a: 0.35 + Math.random() * 0.55,
      }));
      stars = Array.from({ length: 70 }, () => ({
        x: Math.random() * w,
        y: Math.random() * h * 0.75,
        r: 0.5 + Math.random() * 1.1,
        ph: Math.random() * Math.PI * 2,
      }));
    }

    function resize() {
      w = c.width = window.innerWidth;
      h = c.height = window.innerHeight;
      make();
    }

    let t = 0;
    function frame() {
      t += 0.016;
      ctx.clearRect(0, 0, w, h);

      for (const s of stars) {
        const tw = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.6 + s.ph));
        ctx.globalAlpha = tw;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 1;
      for (const f of flakes) {
        f.y += f.vy;
        f.sway += 0.012;
        f.x += Math.sin(f.sway) * 0.35;
        if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
        if (f.x > w + 4) f.x = -4;
        if (f.x < -4) f.x = w + 4;
        ctx.globalAlpha = f.a;
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(frame);
    }

    window.addEventListener('resize', resize);
    resize();
    requestAnimationFrame(frame);
  }

  /* ------------------------------ консоль ------------------------------ */

  const LOG_CAP = 600;

  function appendLog(entry) {
    const body = el.consoleBody;
    const line = document.createElement('div');
    line.className = `line ${entry.level || 'info'}`;
    const ts = new Date(entry.t || Date.now()).toLocaleTimeString('ru-RU');
    line.innerHTML = `<span class="ts">${ts}</span>`;
    line.appendChild(document.createTextNode(entry.line ?? ''));
    body.appendChild(line);
    while (body.childNodes.length > LOG_CAP) body.removeChild(body.firstChild);
    body.scrollTop = body.scrollHeight;
  }

  function toggleConsole(force) {
    const open = force !== undefined ? force : !el.consoleDrawer.classList.contains('open');
    el.consoleDrawer.classList.toggle('open', open);
    el.consoleDrawer.setAttribute('aria-hidden', String(!open));
    document.body.classList.toggle('console-open', open);
    if (open) el.consoleBody.scrollTop = el.consoleBody.scrollHeight;
  }

  /* ------------------------------ тост / ошибки ------------------------------ */

  function showError(msg) {
    lastError = msg;
    renderHint();
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.hidden = true; lastError = null; renderHint(); }, 7000);
    renderPlay();
  }

  /* ------------------------------ рендер ------------------------------ */

  function renderTop() {
    const nick = (S && S.settings.nick) || 'Player';
    el.accNick.textContent = nick;
    el.heroNick.textContent = nick;
    el.profileSub.textContent = nick;
  }

  function renderVersionCard() {
    const st = S && S.status ? S.status[selected] : null;
    el.vVer.textContent = (S && S.mc) || '1.21.11';
    el.vLoader.textContent = LOADER_NAMES[selected];
    el.vLoader.className = `v-loader ${selected}`;
    el.vIcon.className = `v-icon ${selected}`;
    el.vIcon.innerHTML = loaderIcon(selected);
    el.vStatus.classList.toggle('on', !!(st && st.installed));

    const f = S && S.status && S.status.fabric;
    const g = S && S.status && S.status.forge;
    el.vpStateFabric.textContent = f && f.installed ? 'установлена · готова' : 'не установлена';
    el.vpStateFabric.className = f && f.installed ? 'ok' : '';
    el.vpStateForge.textContent = g && g.installed ? 'установлена · готова' : 'не установлена';
    el.vpStateForge.className = g && g.installed ? 'ok' : '';

    document.querySelectorAll('.vp-item').forEach((item) => {
      item.classList.toggle('active', item.dataset.loader === selected);
      const icon = item.querySelector('.vp-icon');
      if (icon) icon.innerHTML = loaderIcon(item.dataset.loader);
    });
  }

  function fmtMb(bytes) {
    if (!bytes) return '';
    if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 ** 3)).toFixed(2) + ' ГБ';
    return Math.max(1, Math.round(bytes / (1024 * 1024))) + ' МБ';
  }

  function renderPlay() {
    const btn = el.playBtn;
    btn.classList.remove('busy', 'running');
    btn.disabled = false;
    el.playBar.style.width = '0%';

    if (opActive) {
      btn.classList.add('busy');
      btn.disabled = true;
      el.playLabel.textContent = opKind === 'install' ? 'УСТАНОВКА' : 'ПОДГОТОВКА';
      if (progress) {
        el.playBar.style.width = `${Math.round(progress.overall * 100)}%`;
        let sub = progress.label || '…';
        if (progress.totalBytes > 1024 * 1024) {
          sub += ` · ${fmtMb(progress.doneBytes)} / ${fmtMb(progress.totalBytes)}`;
        }
        el.playSub.textContent = sub;
      } else {
        el.playSub.textContent = 'запуск…';
      }
      return;
    }

    if (S && S.game) {
      btn.classList.add('running');
      btn.disabled = true;
      el.playLabel.textContent = 'ИГРА ИДЁТ';
      el.playSub.textContent = S.game.versionId;
      return;
    }

    if (lastError) {
      el.playLabel.textContent = 'ПОВТОРИТЬ';
      el.playSub.textContent = 'нажми ещё раз';
      return;
    }

    const st = S && S.status ? S.status[selected] : null;
    if (st && st.installed) {
      el.playLabel.textContent = 'ИГРАТЬ';
      el.playSub.textContent = 'готово к запуску';
    } else {
      el.playLabel.textContent = 'УСТАНОВИТЬ';
      el.playSub.textContent = `скачать ${LOADER_NAMES[selected]} и играть`;
    }
  }

  function renderHint() {
    if (lastError) {
      el.hint.textContent = lastError;
      el.hint.classList.add('err');
      return;
    }
    el.hint.classList.remove('err');
    if (!S) { el.hint.textContent = 'подключение…'; return; }

    const parts = [];
    parts.push(S.java && S.java.found ? `Java ${S.java.major} ✓` : 'Java не найдена — поставим сами');
    const f = S.status.fabric.installed ? 'Fabric ✓' : 'Fabric — нет';
    const g = S.status.forge.installed ? 'Forge ✓' : 'Forge — нет';
    parts.push(f, g);
    try {
      const dir = String(S.settings.gameDir).split(/[\\/]/).filter(Boolean).pop() || S.settings.gameDir;
      parts.push(dir);
    } catch {}
    el.hint.textContent = parts.join('  ·  ');
  }

  function render() {
    renderTop();
    renderVersionCard();
    renderPlay();
    renderHint();
  }

  /* ------------------------------ API ------------------------------ */

  async function api(url, opts) {
    const res = await fetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok) throw new Error((data && data.error) || `HTTP ${res.status}`);
    return data;
  }

  function syncSkin() {
    const nick = S && S.settings && S.settings.nick;
    if (nick && applySkin.doneFor !== nick) {
      applySkin.doneFor = nick;
      applySkin(nick);
    }
  }

  async function refreshState() {
    S = await api('/api/state');
    render();
    syncSkin();
  }

  function connectEvents() {
    const es = new EventSource('/api/events');

    es.onmessage = (msg) => {
      let ev;
      try { ev = JSON.parse(msg.data); } catch { return; }

      switch (ev.type) {
        case 'state':
          S = ev.data;
          render();
          syncSkin();
          break;

        case 'op':
          if (ev.event === 'start') {
            opActive = true;
            opKind = ev.kind;
            progress = null;
            lastError = null;
            el.toast.hidden = true;
            toggleConsole(true);
          } else if (ev.event === 'end') {
            opActive = false;
            progress = null;
            if (!ev.ok && ev.error) showError(ev.error);
          }
          renderPlay();
          break;

        case 'progress':
          progress = ev;
          renderPlay();
          break;

        case 'game':
          if (ev.event === 'start') toggleConsole(true);
          refreshState().catch(() => {});
          break;

        case 'log':
          appendLog(ev);
          break;

        default:
          break;
      }
    };

    es.onerror = () => {
      /* EventSource сам переподключится */
    };
  }

  /* ------------------------------ события UI ------------------------------ */

  function bindUi() {
    // карточки слева
    document.querySelectorAll('[data-open]').forEach((btn) => {
      btn.addEventListener('click', () => openModal(btn.dataset.open));
    });
    $('accountChip').addEventListener('click', () => openModal('modal-profile'));
    $('btnSettings').addEventListener('click', () => openModal('modal-settings'));

    // консоль
    $('btnConsole').addEventListener('click', () => toggleConsole());
    $('consoleClose').addEventListener('click', () => toggleConsole(false));
    $('consoleClear').addEventListener('click', () => { el.consoleBody.innerHTML = ''; });

    // попап версии
    el.versionCard.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = el.versionPopup.hidden;
      el.versionPopup.hidden = !open;
      el.versionCard.classList.toggle('open', open);
    });
    document.addEventListener('click', (e) => {
      if (!el.versionPopup.hidden && !el.versionPopup.contains(e.target)) {
        el.versionPopup.hidden = true;
        el.versionCard.classList.remove('open');
      }
    });
    el.versionPopup.querySelectorAll('.vp-item').forEach((item) => {
      item.addEventListener('click', () => {
        selected = item.dataset.loader;
        localStorage.setItem('fp.loader', selected);
        el.versionPopup.hidden = true;
        el.versionCard.classList.remove('open');
        lastError = null;
        render();
      });
    });

    // играть
    el.playBtn.addEventListener('click', async () => {
      if (opActive || (S && S.game)) return;
      lastError = null;
      el.toast.hidden = true;
      try {
        await api('/api/launch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ loader: selected }),
        });
      } catch (e) {
        showError(e.message);
      }
    });

    // Esc
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      closeModals();
      if (!el.versionPopup.hidden) {
        el.versionPopup.hidden = true;
        el.versionCard.classList.remove('open');
      } else if (el.consoleDrawer.classList.contains('open')) {
        toggleConsole(false);
      }
    });

    bindModals();
  }

  /* ------------------------------ модалки ------------------------------ */

  function openModal(id) {
    closeModals();
    const m = $(id);
    if (!m) return;
    if (id === 'modal-profile') el.inpNick.value = (S && S.settings.nick) || 'Player';
    if (id === 'modal-settings') fillSettingsForm();
    m.hidden = false;
  }

  function closeModals() {
    document.querySelectorAll('.modal-overlay').forEach((m) => { m.hidden = true; });
  }

  function fillSettingsForm() {
    if (!S) return;
    const gb = (S.settings.maxRamMB || 4096) / 1024;
    el.inpRam.value = String(gb);
    updateRamLabel();
    el.inpJava.value = S.settings.javaPath || '';
    el.inpGameDir.value = S.settings.gameDir || '';
    el.javaInfo.textContent = S.java && S.java.found
      ? `Найдена: Java ${S.java.major} · ${S.java.path}`
      : 'Системная Java не найдена — лаунчер скачает её сам при первом запуске';
  }

  function updateRamLabel() {
    const v = Number(el.inpRam.value);
    el.ramValue.textContent = `${v} ГБ`;
    const min = Number(el.inpRam.min), max = Number(el.inpRam.max);
    el.inpRam.style.setProperty('--range', `${((v - min) / (max - min)) * 100}%`);
  }

  function bindModals() {
    document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModals));
    document.querySelectorAll('.modal-overlay').forEach((m) => {
      m.addEventListener('click', (e) => { if (e.target === m) closeModals(); });
    });

    el.inpRam.addEventListener('input', updateRamLabel);

    $('saveProfile').addEventListener('click', async () => {
      try {
        await api('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nick: el.inpNick.value }),
        });
        closeModals();
        refreshState().catch(() => {});
      } catch (e) {
        showError(e.message);
      }
    });

    $('javaAuto').addEventListener('click', () => { el.inpJava.value = ''; });

    $('saveSettings').addEventListener('click', async () => {
      try {
        await api('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            maxRamMB: Math.round(Number(el.inpRam.value) * 1024),
            javaPath: el.inpJava.value.trim(),
            gameDir: el.inpGameDir.value.trim(),
          }),
        });
        closeModals();
        refreshState().catch(() => {});
      } catch (e) {
        showError(e.message);
      }
    });
  }

  /* ------------------------------ старт ------------------------------ */

  async function boot() {
    initSnow();
    initViewer();
    bindUi();
    render();

    try {
      const logs = await api('/api/logs');
      logs.forEach(appendLog);
    } catch {}

    try {
      await refreshState();
    } catch (e) {
      showError('Не удалось связаться с ядром лаунчера: ' + e.message);
    }

    connectEvents();
    appendLog({ t: Date.now(), level: 'ok', line: 'FreePort Launcher готов ✓' });
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
