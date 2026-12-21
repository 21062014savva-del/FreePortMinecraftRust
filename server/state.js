/**
 * Состояние установки: маркеры в versions/.install + реестр version id.
 */
const fs = require('fs');
const path = require('path');
const { MC_VERSION, DATA_DIR } = require('./config');

const REGISTRY_PATH = path.join(DATA_DIR, 'versions.json');

function registryPath(gameDir) {
  return path.join(gameDir, 'versions', '.install', 'registry.json');
}

function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function markerPath(gameDir, name) {
  return path.join(gameDir, 'versions', '.install', `${name}.ok`);
}

function hasMarker(gameDir, name) {
  return fs.existsSync(markerPath(gameDir, name));
}

function writeMarker(gameDir, name, meta = {}) {
  const dir = path.join(gameDir, 'versions', '.install');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(markerPath(gameDir, name), JSON.stringify({ at: Date.now(), ...meta }, null, 2));
}

/** Сохранить/прочитать реестр установленных version id */
function setVersionId(gameDir, key, id) {
  const p = registryPath(gameDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const reg = readJson(p) || {};
  reg[key] = id;
  reg.mc = MC_VERSION;
  fs.writeFileSync(p, JSON.stringify(reg, null, 2));
}

function getVersionId(gameDir, key) {
  const reg = readJson(registryPath(gameDir));
  return reg && typeof reg[key] === 'string' ? reg[key] : undefined;
}

function versionJsonExists(gameDir, id) {
  return !!id && fs.existsSync(path.join(gameDir, 'versions', id, `${id}.json`));
}

/**
 * Сводка по установке для интерфейса.
 */
function getStatus(gameDir) {
  const baseId = MC_VERSION;
  const fabricId = getVersionId(gameDir, 'fabric');
  const forgeId = getVersionId(gameDir, 'forge');

  const fabricInstalled = hasMarker(gameDir, 'fabric') && versionJsonExists(gameDir, fabricId);
  const forgeInstalled = hasMarker(gameDir, 'forge') && versionJsonExists(gameDir, forgeId);

  // База нужна, если установлен хотя бы один загрузчик (или помечена сама)
  const baseInstalled =
    (hasMarker(gameDir, 'base') || fabricInstalled || forgeInstalled) &&
    versionJsonExists(gameDir, baseId);

  return {
    mc: MC_VERSION,
    base: { id: baseId, installed: baseInstalled },
    fabric: { id: fabricId || null, installed: fabricInstalled },
    forge: { id: forgeId || null, installed: forgeInstalled },
  };
}

module.exports = { getStatus, writeMarker, hasMarker, setVersionId, getVersionId, registryPath };
