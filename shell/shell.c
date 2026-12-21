/*
 * FreePort Launcher — нативная оболочка Windows.
 *
 * Двойной клик по FreePortLauncher.exe:
 *   1) запускает ядро (node.exe server/index.js) без консольного окна;
 *   2) читает data\port.txt — фактический порт сервера;
 *   3) открывает окно приложения через Edge/Chrome в режиме --app
 *      (без адресной строки и вкладок — выглядит как обычное приложение);
 *   4) при закрытии окна останавливает ядро.
 *
 * Сборка (Linux, кросс-компиляция):
 *   python3 -m ziglang cc -target x86_64-windows-gnu -O2 -Wall -mwindows \
 *     -o release/FreePortLauncher.exe shell/shell.c
 */
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

#define MUTEX_NAME "Local\\FreePortLauncher_v1"

static char g_exeDir[MAX_PATH];

static void get_exe_dir(void)
{
    DWORD n = GetModuleFileNameA(NULL, g_exeDir, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) {
        strcpy(g_exeDir, ".");
    }
    char *p = strrchr(g_exeDir, '\\');
    if (p) *p = '\0';
}

static int file_exists(const char *p)
{
    DWORD a = GetFileAttributesA(p);
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

/* Запуск процесса; hidden=TRUE — без консольного окна */
static BOOL spawn(const char *cmdline, const char *cwd, BOOL hidden, PROCESS_INFORMATION *pi)
{
    STARTUPINFOA si;
    ZeroMemory(&si, sizeof(si));
    si.cb = sizeof(si);
    if (hidden) {
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_HIDE;
    }
    ZeroMemory(pi, sizeof(*pi));
    /* CreateProcessA может менять буфер команды — копируем */
    char buf[1024];
    if (strlen(cmdline) >= sizeof(buf)) return FALSE;
    strcpy(buf, cmdline);
    return CreateProcessA(NULL, buf, NULL, NULL, FALSE,
                          hidden ? CREATE_NO_WINDOW : 0,
                          NULL, cwd, &si, pi);
}

static int read_port(const char *file)
{
    FILE *f = fopen(file, "r");
    if (!f) return 0;
    int port = 0;
    if (fscanf(f, "%d", &port) != 1) port = 0;
    fclose(f);
    return (port > 0 && port < 65536) ? port : 0;
}

/* Ищем Chromium-браузер для режима приложения (--app) */
static int find_browser(char *out, DWORD outSize)
{
    const char *local = getenv("LOCALAPPDATA");
    const char *pf86 = getenv("ProgramFiles(x86)");
    const char *pf = getenv("ProgramFiles");
    const char *suffixes[] = {
        "\\Microsoft\\Edge\\Application\\msedge.exe",
        "\\Google\\Chrome\\Application\\chrome.exe",
        NULL,
    };
    const char *roots[3];
    int i, s;

    roots[0] = local;
    roots[1] = pf86;
    roots[2] = pf;

    for (i = 0; i < 3; i++) {
        if (!roots[i]) continue;
        for (s = 0; suffixes[s]; s++) {
            snprintf(out, outSize, "%s%s", roots[i], suffixes[s]);
            if (file_exists(out)) return 1;
        }
    }
    /* Явные типовые пути на всякий случай */
    {
        const char *extra[] = {
            "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
            "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
            "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
            "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
            NULL,
        };
        for (s = 0; extra[s]; s++) {
            snprintf(out, outSize, "%s", extra[s]);
            if (file_exists(out)) return 1;
        }
    }
    out[0] = '\0';
    return 0;
}

int main(void)
{
    HANDLE mutex = CreateMutexA(NULL, FALSE, MUTEX_NAME);
    if (mutex && GetLastError() == ERROR_ALREADY_EXISTS) {
        MessageBoxA(NULL,
                    "FreePort Launcher уже запущен.",
                    "FreePort Launcher",
                    MB_OK | MB_ICONINFORMATION);
        CloseHandle(mutex);
        return 0;
    }

    get_exe_dir();

    char nodePath[MAX_PATH];
    char scriptPath[MAX_PATH];
    char dataDir[MAX_PATH];
    char portFile[MAX_PATH];
    snprintf(nodePath, sizeof(nodePath), "%s\\node.exe", g_exeDir);
    snprintf(scriptPath, sizeof(scriptPath), "%s\\server\\index.js", g_exeDir);
    snprintf(dataDir, sizeof(dataDir), "%s\\data", g_exeDir);
    snprintf(portFile, sizeof(portFile), "%s\\port.txt", dataDir);

    if (!file_exists(nodePath)) {
        MessageBoxA(NULL,
                    "Не найден node.exe рядом с FreePortLauncher.exe.\n"
                    "Распакуй всю папку целиком, а не только exe-файл.",
                    "FreePort Launcher", MB_OK | MB_ICONERROR);
        return 1;
    }
    if (!file_exists(scriptPath)) {
        MessageBoxA(NULL,
                    "Не найдена папка server.\n"
                    "Распакуй всю папку целиком, а не только exe-файл.",
                    "FreePort Launcher", MB_OK | MB_ICONERROR);
        return 1;
    }

    DeleteFileA(portFile);

    char cmdline[1024];
    snprintf(cmdline, sizeof(cmdline),
             "\"%s\" \"%s\" --port-file \"%s\"",
             nodePath, scriptPath, portFile);

    PROCESS_INFORMATION nodePi;
    if (!spawn(cmdline, g_exeDir, TRUE, &nodePi)) {
        MessageBoxA(NULL, "Не удалось запустить ядро (node.exe).",
                    "FreePort Launcher", MB_OK | MB_ICONERROR);
        return 1;
    }

    /* Ждём появления data\port.txt (до ~30 секунд) */
    int port = 0;
    int nodeDead = 0;
    for (int i = 0; i < 300; i++) {
        if (WaitForSingleObject(nodePi.hProcess, 100) == WAIT_OBJECT_0) {
            nodeDead = 1;
            break;
        }
        port = read_port(portFile);
        if (port > 0) break;
    }

    if (port <= 0) {
        TerminateProcess(nodePi.hProcess, 1);
        WaitForSingleObject(nodePi.hProcess, 3000);
        MessageBoxA(NULL,
                    nodeDead
                        ? "Ядро лаунчера завершило работу сразу после старта.\n"
                          "Проверь, что рядом лежат папки server, public и node_modules."
                        : "Ядро лаунчера не запустилось за 30 секунд.",
                    "FreePort Launcher", MB_OK | MB_ICONERROR);
        return 1;
    }

    char url[128];
    snprintf(url, sizeof(url), "http://127.0.0.1:%d/", port);

    char browser[MAX_PATH];
    PROCESS_INFORMATION browserPi;
    ZeroMemory(&browserPi, sizeof(browserPi));
    BOOL haveBrowser = FALSE;

    if (find_browser(browser, sizeof(browser))) {
        snprintf(cmdline, sizeof(cmdline),
                 "\"%s\" --app=\"%s\" --user-data-dir=\"%s\\app-profile\" "
                 "--no-first-run --no-default-browser-check "
                 "--window-size=1360,860 --window-position=80,50",
                 browser, url, dataDir);
        haveBrowser = spawn(cmdline, g_exeDir, FALSE, &browserPi);
    }

    if (!haveBrowser) {
        /* Нет Edge/Chrome — открываем системным браузером */
        ShellExecuteA(NULL, "open", url, NULL, g_exeDir, SW_SHOWNORMAL);
    }

    /* Держимся, пока открыто окно приложения */
    if (haveBrowser) {
        for (;;) {
            if (WaitForSingleObject(browserPi.hProcess, 500) == WAIT_OBJECT_0)
                break;
            if (WaitForSingleObject(nodePi.hProcess, 0) == WAIT_OBJECT_0)
                break;
        }
    } else {
        /* Обычный браузер: ждём завершения ядра */
        WaitForSingleObject(nodePi.hProcess, INFINITE);
    }

    /* Останавливаем ядро */
    if (WaitForSingleObject(nodePi.hProcess, 0) != WAIT_OBJECT_0) {
        TerminateProcess(nodePi.hProcess, 0);
        WaitForSingleObject(nodePi.hProcess, 3000);
    }

    if (browserPi.hProcess) CloseHandle(browserPi.hProcess);
    if (browserPi.hThread) CloseHandle(browserPi.hThread);
    CloseHandle(nodePi.hProcess);
    CloseHandle(nodePi.hThread);
    if (mutex) CloseHandle(mutex);
    return 0;
}
