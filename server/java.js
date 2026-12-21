/**
 * Поиск и автоматическая установка Java.
 */
const path = require('path');
const fs = require('fs');
const { DATA_DIR } = require('./config');
const bus = require('./bus');
const {
  getPotentialJavaLocations,
  resolveJava,
  fetchJavaRuntimeManifest,
  createJavaRuntimeManifestInstallWorkflow,
  executeInstallWorkflow,
  createDefaultNodeInstallRuntime,
} = require('@xmcl/installer');

const JAVA_HINTS = ['java-runtime-gamma', 'java-runtime-delta'];

function javaExecutableIn(dir) {
  return path.join(dir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
}

/** Пробуем кандидатов: настроенный путь, JAVA_HOME, PATH */
async function detectSystemJava(preferredPath) {
  const candidates = [];
  if (preferredPath) candidates.push(preferredPath);

  const potential = await getPotentialJavaLocations().catch(() => []);
  candidates.push(...potential);

  // обычный `java` из PATH
  candidates.push(process.platform === 'win32' ? 'java.exe' : 'java');

  const seen = new Set();
  for (const raw of candidates) {
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);
    const info = await resolveJava(raw, { timeout: 5000 }).catch(() => undefined);
    if (info) return info;
  }
  return undefined;
}

/**
 * Гарантирует наличие Java не ниже requiredMajor.
 * Если системной нет — скачивает рантайм Mojang (компонент берётся из version.json).
 * Возвращает { path, source, info }.
 */
async function ensureJava({ requiredMajor, component, preferredPath, session }) {
  const system = await detectSystemJava(preferredPath);
  if (system && system.majorVersion >= requiredMajor) {
    return { path: system.path, source: 'system', info: system };
  }

  // Нужна автоустановка
  const dest = path.join(DATA_DIR, 'java', component || `jre-${requiredMajor}`);
  const exe = javaExecutableIn(dest);

  // Уже скачивали раньше?
  if (fs.existsSync(exe)) {
    const info = await resolveJava(exe, { timeout: 5000 }).catch(() => undefined);
    if (info && info.majorVersion >= requiredMajor) {
      bus.log(`Java ${info.version} найдена в кэше лаунчера`, 'ok');
      return { path: exe, source: 'cache', info };
    }
  }

  const targets = [component, ...JAVA_HINTS].filter(Boolean);
  let lastError;
  for (const target of targets) {
    try {
      if (session) session.stage('java', `Скачивание Java (${target})…`);
      bus.log(`Системной Java ${requiredMajor}+ нет — скачиваем рантайм ${target}…`, 'warn');
      const manifest = await fetchJavaRuntimeManifest({ target });
      const runtime = session ? session.makeRuntime() : createDefaultNodeInstallRuntime();
      await executeInstallWorkflow(createJavaRuntimeManifestInstallWorkflow(manifest, dest), runtime, {
        onEvent: session ? (e) => session.onWorkflowEvent(e) : undefined,
      });
      if (!fs.existsSync(exe)) throw new Error(`Java не найдена после установки: ${exe}`);
      const info = await resolveJava(exe, { timeout: 5000 });
      if (!info) throw new Error('Не удалось запустить скачанную Java');
      bus.log(`Java ${info.version} установлена автоматически`, 'ok');
      return { path: exe, source: 'downloaded', info };
    } catch (e) {
      lastError = e;
      bus.log(`Не удалось установить рантайм ${target}: ${e.message || e}`, 'warn');
    }
  }
  throw lastError || new Error(`Не удалось найти или установить Java ${requiredMajor}+`);
}

module.exports = { detectSystemJava, ensureJava, javaExecutableIn };
