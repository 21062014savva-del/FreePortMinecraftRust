/**
 * FreePort Launcher — веб-интерфейс + API запуска Minecraft.
 */
const path = require('path');
const fs = require('fs');
const express = require('express');

const { MC_VERSION, ROOT, DATA_DIR, PORT } = require('./config');
const bus = require('./bus');
const settingsMod = require('./settings');
const stateMod = require('./state');
const runtime = require('./runtime');
const { InstallSession, ensureEverything } = require('./install');
const { startGame, watchGameLog } = require('./launch');
const { detectSystemJava } = require('./java');

const app = express();
app.use(express.json({ limit: '256kb' }));

/* --------------------------- статика --------------------------- */

app.use(express.static(path.join(ROOT, 'public')));
app.get('/vendor/skinview3d.bundle.js', (req, res) => {
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'node_modules', 'skinview3d', 'bundles', 'skinview3d.bundle.js'));
});
app.get('/vendor/minecraft.woff2', (req, res) => {
  res.type('font/woff2');
  res.sendFile(path.join(ROOT, 'node_modules', 'skinview3d', 'assets', 'minecraft.woff2'));
});

/* --------------------------- state --------------------------- */

let javaCache = { at: 0, value: null };

async function buildState() {
  const settings = settingsMod.load();
  const status = stateMod.getStatus(settings.gameDir);

  let java = { found: false };
  const now = Date.now();
  if (javaCache.value && now - javaCache.at < 15000) {
    java = javaCache.value;
  } else {
    try {
      const info = await detectSystemJava(settings.javaPath);
      java = info
        ? { found: true, path: info.path, version: info.version, major: info.majorVersion }
        : { found: false };
    } catch {
      java = { found: false };
    }
    javaCache = { at: now, value: java };
  }

  return {
    mc: MC_VERSION,
    settings,
    status,
    java,
    ...runtime.snapshot(),
  };
}

async function pushState() {
  try {
    bus.broadcast({ type: 'state', data: await buildState() });
  } catch (e) {
    bus.log(`Не удалось обновить состояние: ${e.message}`, 'warn');
  }
}

/* --------------------------- API --------------------------- */

app.get('/api/state', async (req, res) => {
  try {
    res.json(await buildState());
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/settings', (req, res) => {
  res.json(settingsMod.load());
});

app.post('/api/settings', (req, res) => {
  try {
    const next = settingsMod.update(req.body || {});
    javaCache = { at: 0, value: null };
    res.json(next);
    pushState();
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get('/api/logs', (req, res) => {
  res.json(bus.getLogs());
});

app.get('/api/events', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  bus.addClient(res);
  req.on('close', () => bus.removeClient(res));
});

/* --------------------------- операции --------------------------- */

function busyGuard(res) {
  if (runtime.state.busy) {
    res.status(409).json({
      error:
        runtime.state.busy.kind === 'install'
          ? 'Установка уже идёт'
          : 'Другая операция уже выполняется',
    });
    return false;
  }
  return true;
}

function friendlyError(e) {
  let msg = (e && e.message) || String(e);
  const stacked = [msg];
  let cause = e && e.cause;
  for (let i = 0; cause && i < 4; i += 1) {
    stacked.push(cause.message || '');
    if (cause.code) stacked.push(String(cause.code));
    cause = cause.cause;
  }
  const blob = stacked.join(' ');
  if (/fetch failed|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|network|socket hang up/i.test(blob)) {
    return (
      'Нет доступа в интернет — лаунчер не может скачать файлы Minecraft. ' +
      'Проверь подключение: нужны hosts piston-meta.mojang.com, resources.download.minecraft.net, meta.fabricmc.net, maven.minecraftforge.net.'
    );
  }
  return msg;
}

async function runOp(kind, loader) {
  runtime.state.busy = { kind, loader, startedAt: Date.now() };
  bus.broadcast({ type: 'op', event: 'start', kind, loader });
  bus.broadcast({ type: 'state', data: await buildState() });

  const session = new InstallSession([{ id: 'init', label: 'Подготовка…' }]);
  try {
    const settings = settingsMod.load();
    bus.log(kind === 'install' ? `Установка ${loader} (${MC_VERSION})…` : `Подготовка к запуску (${loader})…`);

    const { javaPath, versionId } = await ensureEverything(loader, settings, session);
    if (!versionId) throw new Error('Не удалось определить версию для запуска');

    if (kind === 'install') {
      bus.log('Установка завершена ✓', 'ok');
      bus.broadcast({ type: 'op', event: 'end', ok: true, kind, loader });
      return;
    }

    // запуск
    bus.log(`Запуск ${versionId} от имени ${settings.nick}…`);
    const proc = await startGame({
      gameDir: settings.gameDir,
      javaPath,
      versionId,
      settings,
    });
    const watcher = watchGameLog(settings.gameDir);

    runtime.state.game = {
      proc,
      versionId,
      loader,
      startedAt: Date.now(),
      stopLog: watcher.stop,
    };

    proc.on('exit', (code, signal) => {
      watcher.stop();
      if (runtime.state.game && runtime.state.game.proc === proc) {
        runtime.state.game = null;
      }
      bus.log(`Игра завершена (${signal || `код ${code}`})`, code === 0 || code === null ? 'ok' : 'warn');
      bus.broadcast({ type: 'game', event: 'exit', code });
      pushState();
    });

    bus.log('Игра запущена ✓', 'ok');
    bus.broadcast({ type: 'game', event: 'start', versionId, loader });
    bus.broadcast({ type: 'op', event: 'end', ok: true, kind, loader });
  } catch (e) {
    const msg = friendlyError(e);
    bus.log(`Ошибка: ${msg}`, 'error');
    if (e && e.stack && process.env.DEBUG) bus.log(String(e.stack), 'debug');
    bus.broadcast({ type: 'op', event: 'end', ok: false, kind, loader, error: msg });
  } finally {
    if (runtime.state.busy && runtime.state.busy.kind === kind) {
      runtime.state.busy = null;
    }
    pushState();
  }
}

app.post('/api/install', (req, res) => {
  const loader = req.body && req.body.loader;
  if (loader !== 'fabric' && loader !== 'forge') {
    return res.status(400).json({ error: 'Нужен loader: fabric или forge' });
  }
  if (!busyGuard(res)) return;
  runOp('install', loader).catch((e) => bus.log(String(e), 'error'));
  res.json({ ok: true });
});

app.post('/api/launch', (req, res) => {
  const loader = req.body && req.body.loader;
  if (loader !== 'fabric' && loader !== 'forge') {
    return res.status(400).json({ error: 'Нужен loader: fabric или forge' });
  }
  if (!busyGuard(res)) return;
  if (runtime.state.game) {
    return res.status(409).json({ error: 'Игра уже запущена' });
  }
  runOp('launch', loader).catch((e) => bus.log(String(e), 'error'));
  res.json({ ok: true });
});

/* --------------------------- скин --------------------------- */

function sendSkin(res, file, maxAge) {
  res.set({
    'Content-Type': 'image/png',
    'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
  });
  fs.createReadStream(file).pipe(res);
}

app.get('/api/skin', async (req, res) => {
  const name = String(req.query.username || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
    return res.status(400).json({ error: 'Некорректный ник' });
  }
  const cacheDir = path.join(DATA_DIR, 'skins');
  const cache = path.join(cacheDir, `${name.toLowerCase()}.png`);
  if (fs.existsSync(cache)) return sendSkin(res, cache, 3600);

  try {
    const uuidRes = await fetch(
      `https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(name)}`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (!uuidRes.ok) throw new Error('Игрок не найден');
    const { id } = await uuidRes.json();

    const profRes = await fetch(
      `https://sessionserver.mojang.com/session/minecraft/profile/${id}?unsigned=false`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (!profRes.ok) throw new Error('Профиль недоступен');
    const prof = await profRes.json();
    const prop = (prof.properties || []).find((p) => p.name === 'textures');
    if (!prop) throw new Error('Скин не найден');
    const data = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf8'));
    const skinUrl = data.textures && data.textures.SKIN && data.textures.SKIN.url;
    if (!skinUrl) throw new Error('Скин не найден');

    const pngRes = await fetch(skinUrl, { signal: AbortSignal.timeout(15000) });
    if (!pngRes.ok) throw new Error('Не удалось скачать скин');
    const buf = Buffer.from(await pngRes.arrayBuffer());
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(cache, buf);
    sendSkin(res, cache, 86400);
  } catch (e) {
    res.status(404).json({ error: (e && e.message) || 'Ошибка загрузки скина' });
  }
});

/* --------------------------- старт --------------------------- */

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: err.message || 'Внутренняя ошибка' });
});

/**
 * Запуск HTTP-сервера. Возвращает { server, port }.
 * @param {number} port 0 — случайный свободный порт
 * @param {{portFile?: string}} opts portFile — записать фактический порт в файл
 *   (так нативная оболочка узнаёт, куда открывать окно)
 */
function startServer(port, opts = {}) {
  const basePort = Number.isFinite(port) ? port : Number(process.env.PORT || 3000);
  return new Promise((resolve, reject) => {
    const attempt = (p) => {
      const server = app.listen(p, '0.0.0.0', () => {
        const actual = server.address().port;
        if (opts.portFile) {
          try {
            fs.mkdirSync(path.dirname(opts.portFile), { recursive: true });
            fs.writeFileSync(opts.portFile, String(actual));
          } catch (e) {
            console.error('Не удалось записать port-file:', e.message);
          }
        }
        console.log(`FreePort Launcher запущен: http://localhost:${actual}`);
        console.log(`Версия игры: ${MC_VERSION} · данные: ${DATA_DIR}`);
        resolve({ server, port: actual });
      });
      server.on('error', (err) => {
        if (err.code === 'EADDRINUSE' && p > 0) attempt(p + 1);
        else reject(err);
      });
    };
    attempt(basePort);
  });
}

if (require.main === module) {
  const pfIdx = process.argv.indexOf('--port-file');
  const portFile = pfIdx >= 0 ? process.argv[pfIdx + 1] : undefined;
  if (portFile) {
    try {
      fs.unlinkSync(portFile);
    } catch {
      /* файла и не было */
    }
  }
  startServer(undefined, { portFile }).catch((e) => {
    console.error('Не удалось запустить сервер:', e);
    process.exit(1);
  });
}

module.exports = { app, startServer, MC_VERSION };
