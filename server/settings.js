const fs = require('fs');
const path = require('path');
const { DATA_DIR, DEFAULT_GAME_DIR, MAX_RAM_MB, MIN_RAM_MB } = require('./config');

const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');

const DEFAULTS = {
  nick: 'Player',
  maxRamMB: 4096,
  minRamMB: 512,
  javaPath: '',
  gameDir: DEFAULT_GAME_DIR,
};

function load() {
  try {
    const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

function save(settings) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2));
  return settings;
}

/** Валидация и применение настроек из интерфейса */
function update(patch) {
  const current = load();
  const next = { ...current };

  if (typeof patch.nick === 'string') {
    const nick = patch.nick.trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(nick)) {
      throw new Error('Ник: 3–16 символов, латиница, цифры и «_»');
    }
    next.nick = nick;
  }

  if (patch.maxRamMB !== undefined) {
    const v = Number(patch.maxRamMB);
    if (!Number.isFinite(v) || v < MIN_RAM_MB || v > MAX_RAM_MB) {
      throw new Error(`Память: от ${MIN_RAM_MB / 1024} до ${MAX_RAM_MB / 1024} ГБ`);
    }
    next.maxRamMB = Math.round(v);
  }

  if (patch.minRamMB !== undefined) {
    const v = Number(patch.minRamMB);
    if (!Number.isFinite(v) || v < 256 || v > next.maxRamMB) {
      throw new Error('Мин. память некорректна');
    }
    next.minRamMB = Math.round(v);
  }

  if (patch.javaPath !== undefined) {
    next.javaPath = String(patch.javaPath || '').trim();
  }

  if (patch.gameDir !== undefined) {
    const dir = String(patch.gameDir || '').trim();
    if (!dir) throw new Error('Папка игры не может быть пустой');
    next.gameDir = dir;
  }

  return save(next);
}

module.exports = { load, save, update, DEFAULTS };
