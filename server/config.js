const path = require('path');

const ROOT = path.join(__dirname, '..');

module.exports = {
  /** Целевая версия Minecraft */
  MC_VERSION: '1.21.11',
  ROOT,
  /** Папка с настройками, маркерами установки, кэшем Java */
  DATA_DIR: path.join(ROOT, 'data'),
  /** Папка игры по умолчанию (.minecraft рядом с лаунчером) */
  DEFAULT_GAME_DIR: path.join(ROOT, '.minecraft'),
  /** Порт веб-интерфейса */
  PORT: Number(process.env.PORT || 3000),
  /** Лимиты */
  MAX_RAM_MB: 32768,
  MIN_RAM_MB: 1024,
};
