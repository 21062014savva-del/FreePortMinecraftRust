/**
 * Установка Minecraft 1.21.11, Fabric и Forge.
 *
 * Использует @xmcl/installer: резолверы манифестов + workflow.
 * Прогресс по байтам считается своим download-адаптером.
 */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { once } = require('events');
const { MinecraftFolder, Version } = require('@xmcl/core');
const {
  getVersionList,
  resolveMinecraftVersionJsonInstallFile,
  resolveMinecraftJarInstallFile,
  resolveLibraryInstallFiles,
  resolveAssetMetadataInstallFiles,
  resolveAssetObjectInstallFiles,
  createFabricInstallWorkflow,
  getFabricLoaders,
  getForgeVersionList,
  resolveForgeInstallerFile,
  resolveForgeArtifactVersion,
  createModernForgeInstallWorkflow,
  createDefaultNodeInstallRuntime,
  executeInstallManifest,
  executeInstallWorkflow,
} = require('@xmcl/installer');

const { MC_VERSION } = require('./config');
const bus = require('./bus');
const state = require('./state');
const { detectSystemJava, ensureJava } = require('./java');

const UA = { 'user-agent': 'FreePortLauncher/0.1 (+https://github.com/)' };
const DOWNLOAD_CONCURRENCY = 12;
const EMIT_INTERVAL_MS = 150;

function log(line, level = 'info') {
  bus.log(line, level);
}

/* ------------------------------------------------------------------ */
/* Сессия прогресса                                                    */
/* ------------------------------------------------------------------ */

class InstallSession {
  /**
   * @param {Array<{id:string,label:string}>} steps шаги для общего прогресса
   */
  constructor(steps) {
    this.steps = steps;
    this.index = 0;
    this.frac = 0;
    this.done = 0;
    this.total = 0;
    this.label = steps.length ? steps[0].label : 'Подготовка…';
    this.lastEmit = 0;
  }

  stage(id, label) {
    const i = this.steps.findIndex((s) => s.id === id);
    if (i < 0) return;
    this.index = i;
    this.frac = 0;
    this.done = 0;
    this.total = 0;
    this.label = label || this.steps[i].label;
    this.emit(true);
  }

  setLabel(label) {
    if (!label || label === this.label) return;
    this.label = label;
    this.emit(true);
  }

  floor(frac) {
    if (frac > this.frac) {
      this.frac = frac;
      this.emit(true);
    }
  }

  overall() {
    if (!this.steps.length) return 1;
    return Math.min(1, (this.index + this.frac) / this.steps.length);
  }

  emit(force = false) {
    const now = Date.now();
    if (!force && now - this.lastEmit < EMIT_INTERVAL_MS) return;
    this.lastEmit = now;
    bus.broadcast({
      type: 'progress',
      overall: this.overall(),
      stage: this.index,
      stageCount: this.steps.length,
      label: this.label,
      doneBytes: Math.round(this.done),
      totalBytes: Math.round(this.total),
    });
  }

  makeRuntime() {
    return createDefaultNodeInstallRuntime({ download: (files) => this.download(files) });
  }

  /** События внутренних workflow (Fabric/Forge/Java) — для подписи этапа */
  onWorkflowEvent(event) {
    if (!event || event.type !== 'task-start') return;
    const task = event.task;
    if (task.type === 'materialize') {
      this.setLabel('Распаковка и настройка файлов…');
      this.floor(0.9);
    } else if (task.type === 'java') {
      this.setLabel('Обработка файлов (Java)…');
      this.floor(0.95);
    } else if (task.type === 'files') {
      const id = String(task.id || '');
      if (id.includes('installer')) this.setLabel('Скачивание установщика Forge…');
      else if (id.includes('fabric')) this.setLabel('Скачивание профиля Fabric…');
      else if (id.includes('libraries') || id.includes('lib')) this.setLabel('Скачивание библиотек…');
    }
  }

  async download(files) {
    if (!files.length) return;
    await pool(files, DOWNLOAD_CONCURRENCY, (file) => this.downloadOne(file));
  }

  async downloadOne(file) {
    const dest = file.path;
    const sized = Number.isFinite(file.size) && file.size > 0;
    const size = sized ? file.size : 0;
    if (sized) {
      this.total += size;
      this.emit();
    }
    await fsp.mkdir(path.dirname(dest), { recursive: true });

    let lastErr;
    for (const url of file.urls) {
      try {
        const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(180000) });
        if (!res.ok) {
          lastErr = new Error(`HTTP ${res.status} — ${url}`);
          continue;
        }
        const tmp = `${dest}.fp.tmp`;
        let actual = 0;
        try {
          if (res.body) {
            const ws = fs.createWriteStream(tmp);
            try {
              for await (const chunk of res.body) {
                actual += chunk.length;
                this.done += chunk.length;
                if (!sized) this.total += chunk.length;
                if (!ws.write(chunk)) await once(ws, 'drain');
              }
              await new Promise((resolve, reject) => ws.end((err) => (err ? reject(err) : resolve())));
            } catch (e) {
              ws.destroy();
              throw e;
            }
          } else {
            const buf = Buffer.from(await res.arrayBuffer());
            actual = buf.length;
            this.done += buf.length;
            if (!sized) this.total += buf.length;
            await fsp.writeFile(tmp, buf);
          }
          await fsp.rename(tmp, dest);
        } catch (e) {
          await fsp.unlink(tmp).catch(() => {});
          throw e;
        }

        // корректировка total, если фактический размер отличался от заявленного
        if (sized && actual !== size) {
          this.total += actual - size;
          if (this.total < this.done) this.total = this.done;
        }
        this.emit();
        return;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error(`Не удалось скачать: ${dest}`);
  }
}

async function pool(items, limit, worker) {
  const queue = [...items];
  const errors = [];
  async function runner() {
    while (queue.length) {
      const item = queue.shift();
      try {
        await worker(item);
      } catch (e) {
        errors.push(e);
      }
    }
  }
  const n = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: n }, runner));
  if (errors.length) {
    const first = errors[0];
    const err = new Error(`${first.message || first} (и ещё ошибок: ${errors.length - 1})`);
    err.cause = first;
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Установка                                                           */
/* ------------------------------------------------------------------ */

async function execFiles(session, id, files) {
  if (!files.length) return;
  const plan = { schemaVersion: 1, tasks: [{ id, type: 'files', files }] };
  await executeInstallManifest(plan, session.makeRuntime(), {
    onEvent: (e) => session.onWorkflowEvent(e),
  });
}

async function installBase(session, gameDir) {
  const folder = MinecraftFolder.from(gameDir);
  session.stage('version', `Скачивание версии ${MC_VERSION}…`);

  const list = await getVersionList();
  const base = (list.versions || []).find((v) => v.id === MC_VERSION);
  if (!base) {
    throw new Error(`Версия ${MC_VERSION} не найдена в манифесте Mojang — возможно, она ещё не вышла`);
  }

  await execFiles(session, 'version-json', [resolveMinecraftVersionJsonInstallFile(base, folder)]);
  log(`Версия ${MC_VERSION}: version.json получен`, 'ok');

  const resolved = await Version.parse(folder, MC_VERSION);

  session.stage('libs', 'Скачивание клиента и библиотек…');
  const jar = resolveMinecraftJarInstallFile(resolved);
  const files = [];
  if (jar) files.push(jar);
  files.push(...resolveLibraryInstallFiles(resolved.libraries, folder, {}));
  files.push(...resolveAssetMetadataInstallFiles(resolved, folder, {}));
  await execFiles(session, 'install-libs', files);
  log(`Клиент и библиотеки: ${files.length} файлов`, 'ok');

  session.stage('assets', 'Скачивание ассетов…');
  const assetFiles = await resolveAssetObjectInstallFiles(resolved, folder, {});
  await execFiles(session, 'assets', assetFiles);
  log(`Ассеты: ${assetFiles.length} файлов`, 'ok');

  state.writeMarker(gameDir, 'base', { mc: MC_VERSION });
  return resolved;
}

async function installFabric(session, gameDir, loaderVersion) {
  const folder = MinecraftFolder.from(gameDir);
  session.stage('fabric', 'Установка Fabric…');

  let pick = loaderVersion;
  if (!pick) {
    const loaders = await getFabricLoaders().catch(() => []);
    const stable = loaders.filter((l) => l.stable);
    pick = (stable[0] || loaders[0] || {}).version;
  }
  if (!pick) throw new Error('Не удалось получить список версий Fabric Loader');

  log(`Fabric Loader ${pick} для ${MC_VERSION}…`);
  const workflow = createFabricInstallWorkflow({
    minecraftVersion: MC_VERSION,
    version: pick,
    minecraft: folder,
    side: 'client',
  });
  const versionId = await executeInstallWorkflow(workflow, session.makeRuntime(), {
    onEvent: (e) => session.onWorkflowEvent(e),
  });

  state.setVersionId(gameDir, 'fabric', versionId);
  state.writeMarker(gameDir, 'fabric', { loader: pick, id: versionId });
  log(`Fabric установлен: ${versionId}`, 'ok');
  return versionId;
}

async function installForge(session, gameDir, javaPath, forgeShort) {
  const folder = MinecraftFolder.from(gameDir);
  session.stage('forge', 'Установка Forge…');

  const list = await getForgeVersionList({ minecraft: MC_VERSION }).catch((e) => {
    throw new Error(`Не удалось получить список версий Forge: ${e.message || e}`);
  });
  let versions = (list.versions || []).filter((v) => !v.mcversion || v.mcversion === MC_VERSION);
  if (forgeShort) versions = versions.filter((v) => v.version === forgeShort);

  if (!versions.length) {
    throw new Error(
      forgeShort
        ? `Forge ${forgeShort} для ${MC_VERSION} не найден`
        : `Для ${MC_VERSION} пока нет ни одной версии Forge — возможно, она ещё не вышла`
    );
  }

  const pref = ['recommended', 'latest', 'common', 'buggy'];
  versions.sort((a, b) => pref.indexOf(a.type) - pref.indexOf(b.type));
  const forge = versions[0];

  const full = forge.version.startsWith(MC_VERSION)
    ? forge.version
    : `${MC_VERSION}-${forge.version}`;
  const artifactVersion = resolveForgeArtifactVersion(MC_VERSION, forge.version);

  log(`Forge ${full} (${forge.type}) для ${MC_VERSION}…`);
  const { file } = resolveForgeInstallerFile(full, forge.installer, folder, { side: 'client' });

  const workflow = createModernForgeInstallWorkflow({
    id: 'forge',
    minecraft: folder,
    minecraftVersion: MC_VERSION,
    installer: file,
    artifactVersion,
    java: javaPath,
    installOptions: { side: 'client' },
    side: 'client',
  });

  const result = await executeInstallWorkflow(workflow, session.makeRuntime(), {
    onEvent: (e) => session.onWorkflowEvent(e),
  });
  const versionId = typeof result === 'string' ? result : result.version;

  state.setVersionId(gameDir, 'forge', versionId);
  state.writeMarker(gameDir, 'forge', { forge: full, id: versionId });
  log(`Forge установлен: ${versionId}`, 'ok');
  return versionId;
}

/**
 * Докачка/проверка библиотек ФИНАЛЬНОЙ версии (включая библиотеки загрузчика).
 * Workflow Fabric пишет только version.json, а Forge гарантирует лишь библиотеки
 * установочного профиля — общая проверка по resolved-версии закрывает обе дыры.
 */
async function ensureFinalLibraries(gameDir, versionId, session) {
  const folder = MinecraftFolder.from(gameDir);
  const resolved = await Version.parse(folder, versionId);
  const files = resolveLibraryInstallFiles(resolved.libraries, folder, {});
  session.setLabel(`Проверка библиотек (${files.length})…`);
  await execFiles(session, 'final-libs', files);
  log(`Библиотеки версии ${versionId}: проверено ${files.length}`, 'ok');
}

/**
 * Полный проход: база (если нужно) + Java + загрузчик (если нужно).
 * Возвращает { javaPath, versionId }.
 */
async function ensureEverything(loader, settings, session) {
  const gameDir = settings.gameDir;
  fs.mkdirSync(gameDir, { recursive: true });

  const status = state.getStatus(gameDir);
  const needBase = !status.base.installed;
  const needLoader = !status[loader].installed;

  if (!needBase && !needLoader) {
    // Всё уже установлено — проверим Java и докачаем библиотеки загрузчика,
    // если их не хватает (workflow писал только version.json)
    session.steps = [
      { id: 'java', label: 'Java' },
      { id: 'finlibs', label: 'Библиотеки' },
    ];
    session.stage('java', 'Проверка Java…');
    const resolved = await Version.parse(gameDir, MC_VERSION).catch(() => null);
    const javaRes = await ensureJava({
      requiredMajor: resolved ? resolved.javaVersion.majorVersion : 21,
      component: resolved ? resolved.javaVersion.component : undefined,
      preferredPath: settings.javaPath,
      session,
    });
    const versionId = state.getVersionId(gameDir, loader);
    if (versionId) {
      session.stage('finlibs', 'Проверка библиотек…');
      await ensureFinalLibraries(gameDir, versionId, session);
    }
    return { javaPath: javaRes.path, versionId };
  }

  const steps = [];
  if (needBase) steps.push({ id: 'version', label: 'Версия Minecraft' });
  steps.push({ id: 'java', label: 'Java' });
  if (needBase) {
    steps.push({ id: 'libs', label: 'Клиент и библиотеки' });
    steps.push({ id: 'assets', label: 'Ассеты' });
  }
  steps.push({ id: loader, label: loader === 'fabric' ? 'Fabric' : 'Forge' });
  steps.push({ id: 'finlibs', label: 'Библиотеки' });
  session.steps = steps;

  let resolved = null;

  if (needBase) {
    const folder = MinecraftFolder.from(gameDir);
    session.stage('version', `Скачивание версии ${MC_VERSION}…`);
    const list = await getVersionList();
    const base = (list.versions || []).find((v) => v.id === MC_VERSION);
    if (!base) {
      throw new Error(`Версия ${MC_VERSION} не найдена в манифесте Mojang — возможно, она ещё не вышла`);
    }
    await execFiles(session, 'version-json', [resolveMinecraftVersionJsonInstallFile(base, folder)]);
    resolved = await Version.parse(folder, MC_VERSION);
  } else {
    resolved = await Version.parse(gameDir, MC_VERSION).catch(() => null);
  }

  session.stage('java', 'Проверка Java…');
  const javaRes = await ensureJava({
    requiredMajor: resolved ? resolved.javaVersion.majorVersion : 21,
    component: resolved ? resolved.javaVersion.component : undefined,
    preferredPath: settings.javaPath,
    session,
  });

  if (needBase) {
    const folder = MinecraftFolder.from(gameDir);
    if (!resolved) resolved = await Version.parse(folder, MC_VERSION);

    session.stage('libs', 'Скачивание клиента и библиотек…');
    const jar = resolveMinecraftJarInstallFile(resolved);
    const files = [];
    if (jar) files.push(jar);
    files.push(...resolveLibraryInstallFiles(resolved.libraries, folder, {}));
    files.push(...resolveAssetMetadataInstallFiles(resolved, folder, {}));
    await execFiles(session, 'install-libs', files);
    log(`Клиент и библиотеки: ${files.length} файлов`, 'ok');

    session.stage('assets', 'Скачивание ассетов…');
    const assetFiles = await resolveAssetObjectInstallFiles(resolved, folder, {});
    await execFiles(session, 'assets', assetFiles);
    log(`Ассеты: ${assetFiles.length} файлов`, 'ok');

    state.writeMarker(gameDir, 'base', { mc: MC_VERSION });
    log(`Базовая версия ${MC_VERSION} установлена`, 'ok');
  }

  let versionId;
  if (needLoader) {
    versionId =
      loader === 'fabric'
        ? await installFabric(session, gameDir)
        : await installForge(session, gameDir, javaRes.path);
  } else {
    versionId = state.getVersionId(gameDir, loader);
  }

  if (versionId) {
    session.stage('finlibs', 'Проверка библиотек…');
    await ensureFinalLibraries(gameDir, versionId, session);
  }

  return { javaPath: javaRes.path, versionId };
}

module.exports = { ensureEverything, InstallSession, log };
