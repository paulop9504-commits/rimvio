const { app, Tray, Menu, nativeImage, shell, BrowserWindow, ipcMain, dialog } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");

const HEALTH = "http://127.0.0.1:38472/health";
const WORK = "http://127.0.0.1:38472/work";

let tray = null;
let mainWindow = null;
let studioWindow = null;
let agentChild = null;
let quitting = false;
let lastHealth = null;
let updateLabel = "";
let updateReady = false;
let autoUpdater = null;

function desktopMode() {
  const mode = String(process.env.RIMVIO_DESKTOP_MODE || "companion").toLowerCase();
  return mode === "studio" ? "studio" : "companion";
}

function studioUrl() {
  return (
    process.env.RIMVIO_DESKTOP_URL ||
    process.env.RIMVIO_STUDIO_URL ||
    "http://127.0.0.1:3000/platform/studio"
  );
}

function isOnlineGuess() {
  return process.env.RIMVIO_FORCE_OFFLINE !== "1";
}

try {
  autoUpdater = require("electron-updater").autoUpdater;
} catch {
  autoUpdater = null;
}

function packagedAgentPath() {
  return path.join(process.resourcesPath, "agent.cjs");
}

function unpackagedAgentEntry() {
  return path.join(__dirname, "..", "..", "local-agent", "src", "desktop-main.ts");
}

function startAgent() {
  if (agentChild || quitting) {
    return;
  }
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    RIMVIO_API_BASE_URL: process.env.RIMVIO_API_BASE_URL || "https://rimvio.com",
    RIMVIO_PC_APP_VERSION: (() => {
      try {
        return require("../package.json").version;
      } catch {
        return "0.0.0";
      }
    })(),
  };

  if (app.isPackaged && fs.existsSync(packagedAgentPath())) {
    agentChild = spawn(process.execPath, [packagedAgentPath()], {
      env,
      stdio: "ignore",
      windowsHide: true,
    });
  } else {
    const cwd = path.join(__dirname, "..", "..", "local-agent");
    const tsxBin = path.join(cwd, "node_modules", "tsx", "dist", "cli.mjs");
    const entry = unpackagedAgentEntry();
    if (fs.existsSync(tsxBin) && fs.existsSync(entry)) {
      agentChild = spawn(process.execPath, [tsxBin, entry], {
        cwd,
        env,
        stdio: "ignore",
        windowsHide: true,
      });
    } else {
      agentChild = spawn("npx", ["tsx", "src/desktop-main.ts"], {
        cwd,
        env,
        stdio: "ignore",
        shell: true,
        windowsHide: true,
      });
    }
  }

  agentChild.on("exit", () => {
    agentChild = null;
    if (!quitting) {
      setTimeout(startAgent, 2500);
    }
  });
}

function fetchJsonPost(url, body) {
  return new Promise((resolve) => {
    const data = JSON.stringify(body);
    const req = http.request(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(data),
        },
      },
      (res) => {
        let chunk = "";
        res.on("data", (part) => {
          chunk += part;
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(chunk));
          } catch {
            resolve(null);
          }
        });
      },
    );
    req.on("error", () => resolve(null));
    req.write(data);
    req.end();
  });
}

function appIconPath() {
  return path.join(__dirname, "..", "build", "icon.png");
}

function fetchJson(url) {
  return new Promise((resolve) => {
    http
      .get(url, (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(body));
          } catch {
            resolve(null);
          }
        });
      })
      .on("error", () => resolve(null));
  });
}

function pollHealth(onUpdate) {
  void fetchJson(HEALTH).then((body) => onUpdate(body));
}

function windowPrefs(title, backgroundColor) {
  return {
    width: 1280,
    height: 840,
    minWidth: 880,
    minHeight: 620,
    backgroundColor,
    icon: appIconPath(),
    show: false,
    autoHideMenuBar: true,
    title,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#00000000",
      symbolColor: backgroundColor === "#0e0e11" ? "#a1a1aa" : "#3f3f46",
      height: 40,
    },
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
}

function showMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  mainWindow = new BrowserWindow(windowPrefs("Rimvio PC", "#dfe6ee"));
  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });
  mainWindow.on("close", (event) => {
    if (!quitting && process.platform === "win32") {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  void mainWindow.loadFile(path.join(__dirname, "ui", "shell.html"));
}

function showStudioWindow() {
  if (studioWindow && !studioWindow.isDestroyed()) {
    studioWindow.show();
    studioWindow.focus();
    return;
  }
  studioWindow = new BrowserWindow(windowPrefs("Rimvio Studio", "#0e0e11"));
  studioWindow.once("ready-to-show", () => {
    if (studioWindow && !studioWindow.isDestroyed()) {
      studioWindow.show();
    }
  });
  studioWindow.on("closed", () => {
    studioWindow = null;
  });
  const url = studioUrl();
  void studioWindow.loadURL(url).catch(() => {
    void studioWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      `<html><body style="font-family:system-ui;background:#0e0e11;color:#fff;padding:40px">
        <h1>Rimvio Studio</h1>
        <p>Could not load <code>${url}</code>.</p>
        <p>Start SaaS with <code>npm run dev</code>, then reopen Studio.</p>
      </body></html>`,
    ));
  });
}

function createDesktopShortcut() {
  if (process.platform !== "win32") {
    return { ok: false, message: "Desktop shortcuts are implemented for Windows in Phase 1" };
  }
  try {
    const desktop = path.join(os.homedir(), "Desktop");
    const shortcut = path.join(desktop, "Rimvio.lnk");
    const target = process.execPath;
    const ok = shell.writeShortcutLink(shortcut, {
      target,
      cwd: path.dirname(target),
      description: "Rimvio Desktop",
      icon: appIconPath(),
      iconIndex: 0,
    });
    return ok
      ? { ok: true, message: `Created ${shortcut}` }
      : { ok: false, message: "writeShortcutLink failed" };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "shortcut failed" };
  }
}

function rebuildTray(health) {
  if (!tray) {
    return;
  }
  lastHealth = health;
  const paired = Boolean(health?.paired);
  const code = health?.displayCode ? String(health.displayCode) : "";
  const status = paired ? "연결됨" : code ? `연결 준비 ${code}` : "연결 대기";
  const tip = updateLabel ? `Rimvio PC · ${status} · ${updateLabel}` : `Rimvio PC · ${status}`;
  tray.setToolTip(tip);
  const template = [
    { label: `Rimvio Desktop · ${status}`, enabled: false },
    ...(updateLabel ? [{ label: updateLabel, enabled: false }] : []),
    { type: "separator" },
    {
      label: "Hub Studio 열기",
      click: () => {
        showStudioWindow();
      },
    },
    {
      label: "Rimvio PC 열기",
      click: () => {
        showMainWindow();
      },
    },
    {
      label: "Rimvio 웹 열기",
      click: () => {
        void shell.openExternal("https://rimvio.com/?pcConnect=1");
      },
    },
    {
      label: "바탕화면 바로가기",
      click: () => {
        createDesktopShortcut();
      },
    },
    {
      label: "업데이트 확인",
      click: () => {
        if (autoUpdater && app.isPackaged) {
          updateLabel = "업데이트 확인 중";
          rebuildTray(lastHealth);
          void autoUpdater.checkForUpdates();
        }
      },
    },
  ];
  if (updateReady && autoUpdater) {
    template.push({
      label: "지금 업데이트하고 다시 시작",
      click: () => {
        quitting = true;
        autoUpdater.quitAndInstall(false, true);
      },
    });
  }
  template.push({ type: "separator" }, { label: "종료", click: () => app.quit() });
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

function wireAutoUpdate() {
  if (!autoUpdater || !app.isPackaged) {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => {
    updateLabel = "업데이트 확인 중";
    rebuildTray(lastHealth);
  });
  autoUpdater.on("update-available", () => {
    updateLabel = "업데이트 받는 중";
    rebuildTray(lastHealth);
  });
  autoUpdater.on("update-not-available", () => {
    updateLabel = "";
    rebuildTray(lastHealth);
  });
  autoUpdater.on("error", () => {
    updateLabel = "";
    rebuildTray(lastHealth);
  });
  autoUpdater.on("update-downloaded", () => {
    updateReady = true;
    updateLabel = "다시 시작하면 업데이트";
    rebuildTray(lastHealth);
  });
  void autoUpdater.checkForUpdates();
}

const TRAY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAsTAAALEwEAmpwYAAAAIUlEQVQ4y2NgGAWjYBSMglEwCkbBKBgFo2AUjIJRMAoGNwAAM/wBAQ0Kz4oAAAAASUVORK5CYII=";

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  ipcMain.handle("pc-snapshot", async () => {
    const [health, work] = await Promise.all([fetchJson(HEALTH), fetchJson(WORK)]);
    return { health, work };
  });

  ipcMain.handle("pc-run", async (_event, text) => {
    return fetchJsonPost("http://127.0.0.1:38472/run", { text });
  });

  ipcMain.handle("pc-open-rimvio", async () => {
    await shell.openExternal("https://rimvio.com/?pcConnect=1");
    return true;
  });

  ipcMain.handle("desktop-env", async () => {
    const online = isOnlineGuess();
    return {
      environment: online ? "desktop" : "local_first",
      online,
      version: app.getVersion(),
      mode: desktopMode(),
      studioUrl: studioUrl(),
    };
  });

  ipcMain.handle("desktop-capabilities", async () => {
    const online = isOnlineGuess();
    return [
      { capability: "studio_ui", available: true },
      { capability: "local_filesystem", available: true, requiresApproval: true, reason: "Phase 2 expands full workspace FS" },
      { capability: "local_terminal", available: false, reason: "Phase 2 — Local Terminal IPC" },
      { capability: "cloud_hub", available: online, requiresOnline: true },
      { capability: "local_hub", available: true },
      { capability: "llm_gateway", available: true },
      { capability: "browser_automation", available: true },
      { capability: "offline_work", available: true },
      { capability: "desktop_shortcut", available: process.platform === "win32" },
      { capability: "auto_update", available: Boolean(autoUpdater) && app.isPackaged },
      { capability: "sync_cloud", available: online, reason: online ? "Phase 3 selective sync" : "Offline" },
    ];
  });

  ipcMain.handle("desktop-open-studio", async () => {
    showStudioWindow();
    return true;
  });

  ipcMain.handle("desktop-open-companion", async () => {
    showMainWindow();
    return true;
  });

  ipcMain.handle("desktop-open-path", async (_event, target) => {
    if (!target || typeof target !== "string") {
      return { ok: false, message: "path required" };
    }
    const result = await shell.openPath(target);
    return result ? { ok: false, message: result } : { ok: true };
  });

  ipcMain.handle("desktop-pick-folder", async () => {
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showOpenDialog(win ?? undefined, {
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths[0]) {
      return { ok: false, message: "cancelled" };
    }
    return { ok: true, path: result.filePaths[0] };
  });

  ipcMain.handle("desktop-create-shortcut", async () => createDesktopShortcut());

  ipcMain.handle("desktop-sync-status", async () => ({
    ok: true,
    policy: "manual",
    cloud: isOnlineGuess() ? "reachable_assumed" : "offline",
    localOnlyProjects: true,
    selectiveSync: false,
    phase: 3,
    message: "Cloud↔Local Action sync lands in Phase 3 — Local Hub API exists in SaaS module",
  }));

  app.whenReady().then(() => {
    if (process.platform === "win32") {
      app.setLoginItemSettings({ openAtLogin: true, enabled: true });
    }
    tray = new Tray(
      fs.existsSync(appIconPath())
        ? nativeImage.createFromPath(appIconPath()).resize({ width: 16, height: 16 })
        : nativeImage.createFromDataURL(TRAY_PNG),
    );
    rebuildTray(null);
    startAgent();
    if (desktopMode() === "studio") {
      showStudioWindow();
    } else {
      showMainWindow();
    }
    wireAutoUpdate();
    setInterval(() => pollHealth(rebuildTray), 2000);
    pollHealth(rebuildTray);
  });

  app.on("second-instance", () => {
    if (desktopMode() === "studio") showStudioWindow();
    else showMainWindow();
  });
}

app.on("before-quit", () => {
  quitting = true;
  if (agentChild && !agentChild.killed) {
    agentChild.kill();
  }
});

app.on("window-all-closed", () => {
  /* tray app — stay running */
});
