/**
 * FreePort Launcher — Electron-оболочка (нативное окно без браузера).
 *
 * Сборка на Windows:
 *   npm install
 *   npm run dist:win
 * Результат: release-electron\FreePortLauncher-win32-x64\FreePortLauncher.exe
 */
const { app, BrowserWindow, Menu, dialog } = require('electron');
const path = require('path');
const { startServer } = require('../server/index.js');

let mainWindow = null;
let serverHandle = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      const { server, port } = await startServer(0, {});
      serverHandle = server;

      mainWindow = new BrowserWindow({
        width: 1360,
        height: 860,
        minWidth: 960,
        minHeight: 620,
        backgroundColor: '#060d09',
        title: 'FreePort Launcher',
        autoHideMenuBar: true,
        icon: path.join(__dirname, '..', 'public', 'assets', 'icon.png'),
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });

      mainWindow.loadURL(`http://127.0.0.1:${port}`);
      mainWindow.on('closed', () => {
        mainWindow = null;
      });
    } catch (e) {
      dialog.showErrorBox('FreePort Launcher', `Не удалось запустить ядро:\n${e.message}`);
      app.quit();
    }
  });

  const shutdown = () => {
    try {
      if (serverHandle) serverHandle.close();
    } catch {
      /* ignore */
    }
  };

  app.on('before-quit', shutdown);
  app.on('window-all-closed', () => {
    shutdown();
    app.quit();
    process.exit(0); // SSE-соединения держат event loop — выходим явно
  });
}
