/**
 * Запуск игры: offline-профиль, detached-процесс, чтение logs/latest.log.
 */
const path = require('path');
const fsp = require('fs/promises');
const crypto = require('crypto');
const { launch, Version } = require('@xmcl/core');
const bus = require('./bus');

/** Оффлайн UUID (версия 3 из "OfflinePlayer:<ник>") */
function offlineUuid(nick) {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${nick}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Запускает Minecraft. Возвращает child process.
 */
async function startGame({ gameDir, javaPath, versionId, settings }) {
  const resolved = await Version.parse(gameDir, versionId);

  const proc = await launch({
    gamePath: gameDir,
    resourcePath: gameDir,
    javaPath,
    version: resolved,
    gameProfile: {
      name: settings.nick,
      id: offlineUuid(settings.nick),
    },
    accessToken: '0',
    userType: 'legacy',
    launcherName: 'FreePort',
    launcherBrand: 'freeport',
    minMemory: settings.minRamMB,
    maxMemory: settings.maxRamMB,
    extraExecOption: {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    },
  });

  proc.unref?.();
  return proc;
}

/**
 * Читает logs/latest.log и отправляет строки в шину.
 * Возвращает функцию остановки.
 */
function watchGameLog(gameDir) {
  const file = path.join(gameDir, 'logs', 'latest.log');
  let offset = 0;
  let stopped = false;
  let hadData = false;

  const tick = async () => {
    if (stopped) return;
    try {
      const st = await fsp.stat(file);
      if (st.size < offset) offset = 0; // лог ротировался — начинаем заново
      if (st.size > offset) {
        const fh = await fsp.open(file, 'r');
        try {
          const buf = Buffer.alloc(st.size - offset);
          await fh.read(buf, 0, buf.length, offset);
          offset = st.size;
          const text = buf.toString('utf8');
          if (text.trim()) {
            hadData = true;
            for (const line of text.split(/\r?\n/)) {
              if (line.length) bus.log(line, 'game');
            }
          }
        } finally {
          await fh.close();
        }
      }
    } catch {
      /* файла ещё нет */
    }
  };

  const iv = setInterval(() => {
    tick().catch(() => {});
  }, 800);

  return {
    stop() {
      stopped = true;
      clearInterval(iv);
    },
    hadData: () => hadData,
  };
}

module.exports = { startGame, watchGameLog, offlineUuid };
