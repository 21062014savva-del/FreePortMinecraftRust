/*
 * FreePort Launcher — нативная оболочка Windows (Unicode/W-версия).
 *
 * Двойной клик по FreePortLauncher.exe:
 *   1) запускает ядро (node.exe server/index.js) без консольного окна;
 *   2) читает data\port.txt — фактический порт сервера;
 *   3) открывает окно приложения через Edge/Chrome в режиме --app
 *      (без адресной строки и вкладок — выглядит как обычное приложение);
 *   4) при закрытии окна останавливает ядро.
 *
 * Сборка (Linux, кросс-компиляция):
 *   python3 -m ziglang cc -target x86_64-windows-gnu -O2 -Wall \
 *     -Wl,--subsystem,windows -o release/FreePortLauncher.exe shell/shell.c
 */
#include <windows.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

#define MUTEX_NAME L"Local\\FreePortLauncher_v1"

static wchar_t g_exeDir[MAX_PATH];

static void get_exe_dir(void)
{
    DWORD n = GetModuleFileNameW(NULL, g_exeDir, MAX_PATH);
    if (n == 0 || n >= MAX_PATH) {
        wcscpy(g_exeDir, L".");
    }
    wchar_t *p = wcsrchr(g_exeDir, L'\\');
    if (p) *p = L'\0';
}

static int file_exists(const wchar_t *p)
{
    DWORD a = GetFileAttributesW(p);
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

/* Запуск процесса; hidden=TRUE — без консольного окна */
static BOOL spawn(const wchar_t *cmdline, const wchar_t *cwd, BOOL hidden, PROCESS_INFORMATION *pi)
{
    STARTUPINFOW si;
    ZeroMemory(&si, sizeof(si));
    si.cb = sizeof(si);
    if (hidden) {
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_HIDE;
    }
    ZeroMemory(pi, sizeof(*pi));
    /* CreateProcessW может менять буфер команды — копируем */
    wchar_t buf[1024];
    if (wcslen(cmdline) >= 1024) return FALSE;
    wcscpy(buf, cmdline);
    return CreateProcessW(NULL, buf, NULL, NULL, FALSE,
                          hidden ? CREATE_NO_WINDOW : 0,
                          NULL, cwd, &si, pi);
}

static int read_port(const wchar_t *file)
{
    FILE *f = _wfopen(file, L"r");
    if (!f) return 0;
    int port = 0;
    if (fscanf(f, "%d", &port) != 1) port = 0;
    fclose(f);
    return (port > 0 && port < 65536) ? port : 0;
}

/* Ищем Chromium-браузер для режима приложения (--app) */
static int find_browser(wchar_t *out, DWORD outSize)
{
    const wchar_t *local = _wgetenv(L"LOCALAPPDATA");
    const wchar_t *pf86 = _wgetenv(L"ProgramFiles(x86)");
    const wchar_t *pf = _wgetenv(L"ProgramFiles");
    const wchar_t *suffixes[] = {
        L"\\Microsoft\\Edge\\Application\\msedge.exe",
        L"\\Google\\Chrome\\Application\\chrome.exe",
        NULL,
    };
    const wchar_t *roots[3];
    int i, s;

    roots[0] = local;
    roots[1] = pf86;
    roots[2] = pf;

    for (i = 0; i < 3; i++) {
        if (!roots[i]) continue;
        for (s = 0; suffixes[s]; s++) {
            swprintf(out, outSize, L"%ls%ls", roots[i], suffixes[s]);
            if (file_exists(out)) return 1;
        }
    }
    /* Явные типовые пути на всякий случай */
    {
        const wchar_t *extra[] = {
            L"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
            L"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
            L"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
            L"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
            NULL,
        };
        for (s = 0; extra[s]; s++) {
            wcsncpy(out, extra[s], outSize - 1);
            out[outSize - 1] = L'\0';
            if (file_exists(out)) return 1;
        }
    }
    out[0] = L'\0';
    return 0;
}

int main(void)
{
    HANDLE mutex = CreateMutexW(NULL, FALSE, MUTEX_NAME);
    if (mutex && GetLastError() == ERROR_ALREADY_EXISTS) {
        MessageBoxW(NULL,
                    L"FreePort Launcher уже запущен.",
                    L"FreePort Launcher",
                    MB_OK | MB_ICONINFORMATION);
        CloseHandle(mutex);
        return 0;
    }

    get_exe_dir();

    wchar_t nodePath[MAX_PATH];
    wchar_t scriptPath[MAX_PATH];
    wchar_t dataDir[MAX_PATH];
    wchar_t portFile[MAX_PATH];
    swprintf(nodePath, MAX_PATH, L"%ls\\node.exe", g_exeDir);
    swprintf(scriptPath, MAX_PATH, L"%ls\\server\\index.js", g_exeDir);
    swprintf(dataDir, MAX_PATH, L"%ls\\data", g_exeDir);
    swprintf(portFile, MAX_PATH, L"%ls\\port.txt", dataDir);

    if (!file_exists(nodePath)) {
        MessageBoxW(NULL,
                    L"Не найден node.exe рядом с FreePortLauncher.exe.\n"
                    L"Распакуй всю папку целиком, а не только exe-файл.",
                    L"FreePort Launcher", MB_OK | MB_ICONERROR);
        return 1;
    }
    if (!file_exists(scriptPath)) {
        MessageBoxW(NULL,
                    L"Не найдена папка server.\n"
                    L"Распакуй всю папку целиком, а не только exe-файл.",
                    L"FreePort Launcher", MB_OK | MB_ICONERROR);
        return 1;
    }

    DeleteFileW(portFile);

    wchar_t cmdline[1024];
    swprintf(cmdline, 1024,
             L"\"%ls\" \"%ls\" --port-file \"%ls\"",
             nodePath, scriptPath, portFile);

    PROCESS_INFORMATION nodePi;
    if (!spawn(cmdline, g_exeDir, TRUE, &nodePi)) {
        MessageBoxW(NULL, L"Не удалось запустить ядро (node.exe).",
                    L"FreePort Launcher", MB_OK | MB_ICONERROR);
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
        MessageBoxW(NULL,
                    nodeDead
                        ? L"Ядро лаунчера завершило работу сразу после старта.\n"
                          L"Проверь, что рядом лежат папки server, public и node_modules."
                        : L"Ядро лаунчера не запустилось за 30 секунд.",
                    L"FreePort Launcher", MB_OK | MB_ICONERROR);
        return 1;
    }

    wchar_t url[128];
    swprintf(url, 128, L"http://127.0.0.1:%d/", port);

    wchar_t browser[MAX_PATH];
    PROCESS_INFORMATION browserPi;
    ZeroMemory(&browserPi, sizeof(browserPi));
    BOOL haveBrowser = FALSE;

    if (find_browser(browser, MAX_PATH)) {
        swprintf(cmdline, 1024,
                 L"\"%ls\" --app=\"%ls\" --user-data-dir=\"%ls\\app-profile\" "
                 L"--no-first-run --no-default-browser-check "
                 L"--window-size=1360,860 --window-position=80,50",
                 browser, url, dataDir);
        haveBrowser = spawn(cmdline, g_exeDir, FALSE, &browserPi);
    }

    if (!haveBrowser) {
        /* Нет Edge/Chrome — открываем системным браузером */
        ShellExecuteW(NULL, L"open", url, NULL, g_exeDir, SW_SHOWNORMAL);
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
