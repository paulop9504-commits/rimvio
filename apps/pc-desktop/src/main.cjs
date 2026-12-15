const { app, Tray, Menu, nativeImage, shell, BrowserWindow, ipcMain, dialog } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const os = require("node:os");
const { registerPermissionIpc } = require("./permission-gateway.cjs");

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

function localBenchEnabled() {
  return process.env.RIMVIO_LOCAL_BENCH === "1";
}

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
  const isMac = process.platform === "darwin";
  const prefs = {
    width: 1280,
    height: 840,
    minWidth: 880,
    minHeight: 620,
    backgroundColor,
    icon: appIconPath(),
    show: false,
    autoHideMenuBar: true,
    title,
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
  if (!isMac) {
    prefs.titleBarOverlay = {
      color: "#00000000",
      symbolColor: backgroundColor === "#0e0e11" ? "#a1a1aa" : "#3f3f46",
      height: 40,
    };
  }
  return prefs;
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
    if (localBenchEnabled()) return;
    // Tray companion: hide on Win/macOS; do not quit until tray Exit.
    if (!quitting && (process.platform === "win32" || process.platform === "darwin")) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  const page = localBenchEnabled() ? "local-bench.html" : "shell.html";
  void mainWindow.loadFile(path.join(__dirname, "ui", page));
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

  /**
   * P0-1: Companion NL → Product Agent (same Hub path as /api/platform/agent/run).
   * local-agent (:38472) remains for pairing / browser purchase work — not removed.
   * Mode: RIMVIO_PC_RUN_MODE=agent|local|hybrid (default hybrid).
   */
  async function runProductAgentHttp(text, agentOpts = {}) {
    const base = (
      process.env.RIMVIO_DESKTOP_AGENT_URL ||
      process.env.RIMVIO_STUDIO_ORIGIN ||
      "http://127.0.0.1:3000"
    ).replace(/\/$/, "");
    const url = `${base}/api/platform/agent/run`;
    return new Promise((resolve) => {
      const body = {
        utterance: text,
        actorId: "desktop",
        environment: "desktop",
        includeLocalHub: true,
        confirmDestructive: agentOpts.confirmDestructive === true,
        dryRun:
          agentOpts.dryRun === true
            ? true
            : agentOpts.dryRun === false
              ? false
              : process.env.RIMVIO_DESKTOP_AGENT_DRY_RUN === "1"
                ? true
                : undefined,
        allowRealShutdown: agentOpts.allowRealShutdown === true,
        allowRealDesktop: agentOpts.allowRealDesktop === true,
        allowRealFiles: agentOpts.allowRealFiles === true,
        allowRealInstall: agentOpts.allowRealInstall === true,
        confirmSoftwareInstall: agentOpts.confirmSoftwareInstall === true,
        // Capability acquire flags passed as utterance shaping via confirmSoftwareInstall-like bridge
      };
      const data = JSON.stringify(body);
      let parsedUrl;
      try {
        parsedUrl = new URL(url);
      } catch {
        resolve(null);
        return;
      }
      const lib = parsedUrl.protocol === "https:" ? require("node:https") : http;
      const req = lib.request(
        {
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
          path: parsedUrl.pathname,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(data),
          },
          timeout: 60_000,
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
      req.on("timeout", () => {
        req.destroy();
        resolve(null);
      });
      req.write(data);
      req.end();
    });
  }

  function looksLikePairedBrowserWork(text) {
    return /쿠팡|구매|장바구니|결제|브라우저|chrome|쇼핑|상품\s*열어/i.test(String(text || ""));
  }

  function looksLikeDestructiveShutdown(text) {
    return (
      /(컴퓨터|pc|피씨|시스템|윈도우|전원).{0,16}(꺼|종료)/i.test(text) ||
      /(꺼|종료).{0,8}(컴퓨터|pc|피씨|시스템|윈도우|전원)/i.test(text) ||
      /shutdown|power\s*off/i.test(text)
    );
  }

  /** Phase 2.2 — Paint / desktop drawing (allowlisted UI Interact). */
  function looksLikePaintDraw(text) {
    const t = String(text || "");
    return (
      /그림판|mspaint|microsoft\s*paint/i.test(t) ||
      (/(그리|그려|드로잉|paint)/i.test(t) && /(로켓|자동차|별|rocket|car|star|바탕화면)/i.test(t))
    );
  }

  /** Phase 2.3 — CSV folder merge → Excel. */
  function looksLikeCsvMergeWorkflow(text) {
    const t = String(text || "");
    return /\bcsv\b|씨에스브이/i.test(t) && /(합치|병합|merge|통합|모아)/i.test(t);
  }

  /** Phase 2.4 — software discover / install. */
  function looksLikeSoftwareInstall(text) {
    const t = String(text || "");
    return (
      /(프로그램|소프트웨어|software).{0,16}(설치|install|다운로드)/i.test(t) ||
      /(설치|install).{0,16}(프로그램|소프트웨어|software)/i.test(t) ||
      /무료\s*프로그램\s*찾아서\s*설치/i.test(t) ||
      /(없어서|없는데).{0,32}(설치|찾아서\s*설치)/i.test(t)
    );
  }

  /** Phase 2.5 — capability / action acquisition (incl. PDF merge without Action). */
  function looksLikeCapabilityAcquire(text) {
    const t = String(text || "");
    return (
      (/\bpdf\b|피디에프/i.test(t) && /(합치|병합|merge|합쳐)/i.test(t)) ||
      /(기능\s*없|action\s*만들|capability|능력\s*확보)/i.test(t)
    );
  }

  async function approveDangerousDesktopOp(detail) {
    if (process.env.RIMVIO_DESKTOP_IPC_AUTO_APPROVE === "1") {
      return { ok: true, auto: true };
    }
    if (process.env.RIMVIO_DESKTOP_IPC_FORCE_DENY === "1") {
      return { ok: false, message: "권한 거부 (FORCE_DENY)" };
    }
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showMessageBox(win ?? undefined, {
      type: "warning",
      buttons: ["허용 (Dry-run 기본)", "거부"],
      defaultId: 1,
      cancelId: 1,
      title: "Rimvio · 위험 작업 승인",
      message: "파괴적 시스템 작업이 요청되었습니다.",
      detail: `${detail}\n\n기본은 Dry-run입니다. 실제 종료는 RIMVIO_ALLOW_REAL_SHUTDOWN=1 이 필요합니다.`,
    });
    return result.response === 0
      ? { ok: true, approved: true }
      : { ok: false, message: "사용자가 위험 작업 권한을 거부했습니다." };
  }

  async function approveDesktopPaintOp(detail) {
    if (process.env.RIMVIO_DESKTOP_IPC_AUTO_APPROVE === "1") {
      return { ok: true, auto: true };
    }
    if (process.env.RIMVIO_DESKTOP_IPC_FORCE_DENY === "1") {
      return { ok: false, message: "권한 거부 (FORCE_DENY)" };
    }
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showMessageBox(win ?? undefined, {
      type: "info",
      buttons: ["허용", "거부"],
      defaultId: 1,
      cancelId: 1,
      title: "Rimvio · Paint Interact 승인",
      message: "그림판(mspaint) UI Interact가 요청되었습니다.",
      detail: `${detail}\n\n기본은 Dry-run입니다. 실제 mspaint 조작은 RIMVIO_ALLOW_REAL_DESKTOP=1 이 필요합니다.`,
    });
    return result.response === 0
      ? { ok: true, approved: true }
      : { ok: false, message: "사용자가 Paint Interact 권한을 거부했습니다." };
  }

  async function approveDesktopCsvMergeOp(detail) {
    if (process.env.RIMVIO_DESKTOP_IPC_AUTO_APPROVE === "1") {
      return { ok: true, auto: true };
    }
    if (process.env.RIMVIO_DESKTOP_IPC_FORCE_DENY === "1") {
      return { ok: false, message: "권한 거부 (FORCE_DENY)" };
    }
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showMessageBox(win ?? undefined, {
      type: "info",
      buttons: ["허용", "거부"],
      defaultId: 1,
      cancelId: 1,
      title: "Rimvio · CSV→Excel 승인",
      message: "허용 폴더의 CSV 병합 및 Excel 쓰기가 요청되었습니다.",
      detail: `${detail}\n\n기본은 Dry-run입니다. 실제 파일 쓰기는 RIMVIO_ALLOW_REAL_FILES=1 또는 RIMVIO_ALLOW_REAL_DESKTOP=1 이 필요합니다. 덮어쓰기는 별도 확인이 필요합니다.`,
    });
    return result.response === 0
      ? { ok: true, approved: true }
      : { ok: false, message: "사용자가 CSV→Excel 권한을 거부했습니다." };
  }

  async function approveSoftwareInstallOp(detail) {
    if (process.env.RIMVIO_DESKTOP_IPC_AUTO_APPROVE === "1") {
      return { ok: true, auto: true };
    }
    if (process.env.RIMVIO_DESKTOP_IPC_FORCE_DENY === "1") {
      return { ok: false, message: "권한 거부 (FORCE_DENY)" };
    }
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showMessageBox(win ?? undefined, {
      type: "warning",
      buttons: ["설치 승인", "거부"],
      defaultId: 1,
      cancelId: 1,
      title: "Rimvio · 소프트웨어 설치 승인",
      message: "프로그램 다운로드/설치가 요청되었습니다.",
      detail: `${detail}\n\n큐레이션 카탈로그·winget만 사용합니다. 임의 웹 미러 자동 설치 금지.\nPublisher·공식 HTTPS·라이선스·OS 적합성은 카탈로그 검증입니다. 서명은 별도이며, 해시 일치는 게시자 신뢰가 아닙니다.\n기본은 Dry-run입니다. 실제 설치는 RIMVIO_ALLOW_REAL_INSTALL=1 필요.\nUAC를 우회하지 않습니다. 설치·실행 스모크·업무 수행은 서로 다른 단계입니다.`,
    });
    return result.response === 0
      ? { ok: true, approved: true }
      : { ok: false, message: "사용자가 소프트웨어 설치를 거부했습니다." };
  }

  async function approveCapabilityAcquireOp(detail) {
    if (process.env.RIMVIO_DESKTOP_IPC_AUTO_APPROVE === "1") {
      return { ok: true, auto: true };
    }
    if (process.env.RIMVIO_DESKTOP_IPC_FORCE_DENY === "1") {
      return { ok: false, message: "권한 거부 (FORCE_DENY)" };
    }
    const win = BrowserWindow.getFocusedWindow();
    const result = await dialog.showMessageBox(win ?? undefined, {
      type: "info",
      buttons: ["해석/생성 승인", "거부"],
      defaultId: 1,
      cancelId: 1,
      title: "Rimvio · Capability 확보 승인",
      message: "필요한 기능(Action) 검색·생성·검증이 요청되었습니다.",
      detail: `${detail}\n\n기본은 Dry-run(해석만)입니다.\nAction 생성은 승인 후 Sandbox 검증하며, Hub 등록만으로 Trusted 처리하지 않습니다.\n확보만으로 사용자 본 작업을 완료로 표시하지 않습니다.`,
    });
    return result.response === 0
      ? { ok: true, approved: true }
      : { ok: false, message: "사용자가 Capability 확보를 거부했습니다." };
  }

  ipcMain.handle("pc-run", async (_event, text) => {
    const mode = String(process.env.RIMVIO_PC_RUN_MODE || "hybrid").toLowerCase();
    const utterance = String(text || "").trim();

    if (mode === "local") {
      return fetchJsonPost("http://127.0.0.1:38472/run", { text: utterance });
    }

    const preferLocal = mode === "hybrid" && looksLikePairedBrowserWork(utterance);
    if (!preferLocal && mode !== "local") {
      const agentOpts = {};
      if (looksLikeDestructiveShutdown(utterance)) {
        const approved = await approveDangerousDesktopOp(utterance);
        if (!approved.ok) {
          return {
            ok: false,
            source: "product-agent",
            operationStatus: "blocked",
            executionMode: "none",
            message: approved.message || "위험 작업이 차단되었습니다.",
            contract: {
              operationStatus: "blocked",
              executionMode: "none",
              platform: process.platform === "win32" ? "windows" : process.platform,
              completedForReal: false,
            },
          };
        }
        agentOpts.confirmDestructive = true;
        agentOpts.dryRun = process.env.RIMVIO_ALLOW_REAL_SHUTDOWN === "1" ? false : true;
        agentOpts.allowRealShutdown = process.env.RIMVIO_ALLOW_REAL_SHUTDOWN === "1";
      } else if (looksLikePaintDraw(utterance)) {
        const approved = await approveDesktopPaintOp(utterance);
        if (!approved.ok) {
          return {
            ok: false,
            source: "product-agent",
            operationStatus: "blocked",
            executionMode: "none",
            message: approved.message || "Paint Interact가 차단되었습니다.",
            contract: {
              operationStatus: "blocked",
              executionMode: "none",
              platform: process.platform === "win32" ? "windows" : process.platform,
              completedForReal: false,
            },
          };
        }
        // Approval alone is not real — env gate still required
        agentOpts.allowRealDesktop = process.env.RIMVIO_ALLOW_REAL_DESKTOP === "1";
        agentOpts.dryRun = process.env.RIMVIO_ALLOW_REAL_DESKTOP === "1" ? false : true;
      } else if (looksLikeCsvMergeWorkflow(utterance)) {
        const approved = await approveDesktopCsvMergeOp(utterance);
        if (!approved.ok) {
          return {
            ok: false,
            source: "product-agent",
            operationStatus: "blocked",
            executionMode: "none",
            message: approved.message || "CSV→Excel 작업이 차단되었습니다.",
            contract: {
              operationStatus: "blocked",
              executionMode: "none",
              platform: process.platform === "win32" ? "windows" : process.platform,
              completedForReal: false,
            },
          };
        }
        const realFiles =
          process.env.RIMVIO_ALLOW_REAL_FILES === "1" ||
          process.env.RIMVIO_ALLOW_REAL_DESKTOP === "1";
        agentOpts.allowRealFiles = realFiles;
        agentOpts.allowRealDesktop = realFiles;
        agentOpts.dryRun = realFiles ? false : true;
      } else if (looksLikeSoftwareInstall(utterance)) {
        const approved = await approveSoftwareInstallOp(utterance);
        if (!approved.ok) {
          return {
            ok: false,
            source: "product-agent",
            operationStatus: "blocked",
            executionMode: "none",
            message: approved.message || "소프트웨어 설치가 차단되었습니다.",
            contract: {
              operationStatus: "blocked",
              executionMode: "none",
              platform: process.platform === "win32" ? "windows" : process.platform,
              completedForReal: false,
            },
          };
        }
        const realInstall = process.env.RIMVIO_ALLOW_REAL_INSTALL === "1";
        agentOpts.confirmSoftwareInstall = true;
        agentOpts.allowRealInstall = realInstall;
        agentOpts.dryRun = realInstall ? false : true;
      } else if (looksLikeCapabilityAcquire(utterance)) {
        const approved = await approveCapabilityAcquireOp(utterance);
        if (!approved.ok) {
          return {
            ok: false,
            source: "product-agent",
            operationStatus: "blocked",
            executionMode: "none",
            message: approved.message || "Capability 확보가 차단되었습니다.",
            contract: {
              operationStatus: "blocked",
              executionMode: "none",
              platform: process.platform === "win32" ? "windows" : process.platform,
              completedForReal: false,
            },
          };
        }
        // Approval enables dry-run resolve by default; create/publish still need NL flags + env
        agentOpts.dryRun = process.env.RIMVIO_ALLOW_ACTION_CREATE === "1" ? false : true;
      }

      const agent = await runProductAgentHttp(utterance, agentOpts);
      if (agent && agent.run) {
        const contract = agent.contract || agent.run.desktopContract || null;
        return {
          ok: agent.ok === true && contract?.operationStatus !== "failed",
          source: "product-agent",
          executionId: agent.run.id,
          run: agent.run,
          honesty: agent.honesty,
          contract,
          operationStatus: contract?.operationStatus,
          executionMode: contract?.executionMode,
          message: agent.run.message,
          openRimvio: false,
        };
      }
      if (mode === "agent") {
        return {
          ok: false,
          source: "product-agent",
          error: "agent_unreachable",
          operationStatus: "failed",
          message:
            "Product Agent API에 연결하지 못했습니다. SaaS(npm run dev)를 켠 뒤 다시 시도하세요.",
        };
      }
    }

    const local = await fetchJsonPost("http://127.0.0.1:38472/run", { text: utterance });
    return {
      ...(local && typeof local === "object" ? local : { ok: false, error: "local_agent_unreachable" }),
      source: "local-agent",
      note: "Paired browser / purchase path (local-agent). Hub Product Agent is separate.",
    };
  });

  ipcMain.handle("pc-open-rimvio", async () => {
    await shell.openExternal("https://rimvio.com/?pcConnect=1");
    return true;
  });

  ipcMain.handle("desktop-env", async () => {
    const online = isOnlineGuess();
    const platform =
      process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : process.platform;
    return {
      environment: online ? "desktop" : "local_first",
      online,
      version: app.getVersion(),
      mode: desktopMode(),
      studioUrl: studioUrl(),
      platform,
      arch: process.arch,
      osActionRuntime:
        process.platform === "win32" ? "windows-local" : process.platform === "darwin" ? "macos-local" : "none",
      osActionRuntimeNote:
        process.platform === "darwin"
          ? "macos-local allowlisted FS/app — Accessibility UI Automation not shipped"
          : process.platform === "win32"
            ? "windows-local available for gated Hub Actions"
            : "unsupported desktop OS for local Actions",
    };
  });

  ipcMain.handle("desktop-capabilities", async () => {
    const online = isOnlineGuess();
    return [
      { capability: "studio_ui", available: true },
      {
        capability: "local_filesystem",
        available: true,
        requiresApproval: true,
        reason: "Phase 2 allowlisted roots + approval IPC",
      },
      {
        capability: "local_terminal",
        available: true,
        requiresApproval: true,
        reason: "Phase 2 allowlisted argv + approval; real exec needs RIMVIO_ALLOW_REAL_TERMINAL=1",
      },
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

  registerPermissionIpc({ ipcMain, dialog, BrowserWindow });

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
    const { resolveSafePath } = require("./permission-gateway.cjs");
    const safe = resolveSafePath(target);
    if (!safe.ok) {
      return { ok: false, message: safe.reason };
    }
    const result = await shell.openPath(safe.absolute);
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

  function resolveNodeExe() {
    const candidates = [
      process.env.RIMVIO_NODE_EXE || "",
      process.env.ProgramFiles ? path.join(process.env.ProgramFiles, "nodejs", "node.exe") : "",
      process.env["ProgramFiles(x86)"]
        ? path.join(process.env["ProgramFiles(x86)"], "nodejs", "node.exe")
        : "",
      "C:\\Program Files\\nodejs\\node.exe",
    ];
    for (const candidate of candidates) {
      if (candidate && fs.existsSync(candidate)) return candidate;
    }
    return "";
  }

  function findLocalBenchRoot() {
    const starts = [__dirname, process.cwd(), app.getAppPath()];
    const tried = [];
    for (const start of starts) {
      let dir = path.resolve(start);
      for (let i = 0; i < 8; i += 1) {
        const script = path.join(dir, "scripts", "local-agent-bench.ts");
        tried.push(script);
        if (fs.existsSync(script)) return { repoRoot: dir, script, tried };
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
      }
    }
    return { repoRoot: null, script: null, tried };
  }

  function runLocalBench(extraEnv) {
    const found = findLocalBenchRoot();
    if (!found.repoRoot) {
      return Promise.resolve({
        ok: false,
        reason: "bench_missing",
        dirname: __dirname,
        cwd: process.cwd(),
        tried: found.tried.slice(0, 8),
      });
    }
    const repoRoot = found.repoRoot;
    const nodeExe = resolveNodeExe();
    const npxCli = nodeExe ? path.join(path.dirname(nodeExe), "node_modules", "npm", "bin", "npx-cli.js") : "";
    if (!nodeExe || !fs.existsSync(npxCli)) {
      return Promise.resolve({ ok: false, reason: "node_missing", repoRoot });
    }
    return new Promise((resolve) => {
      const childEnv = {
        ...process.env,
        PATH: `${path.dirname(nodeExe)};${process.env.PATH || ""}`,
        ACTION_PLATFORM_ROOT: path.join(repoRoot, "data", "local-agent"),
        RIMVIO_ENV: "local_first",
        ACTION_PLATFORM_INCLUDE_LOCAL_HUB: "1",
        SUPABASE_SERVICE_ROLE_KEY: "",
        SUPABASE_URL: "",
        NEXT_PUBLIC_SUPABASE_URL: "",
        VERCEL: "",
        VERCEL_ENV: "",
        VERCEL_URL: "",
        ...extraEnv,
      };
      delete childEnv.ELECTRON_RUN_AS_NODE;
      const real = childEnv.RIMVIO_LOCAL_REAL === "1";
      if (real) {
        childEnv.RIMVIO_ALLOW_REAL_DESKTOP = "1";
        childEnv.RIMVIO_ALLOW_REAL_FILES = "1";
        childEnv.RIMVIO_ALLOW_REAL_INSTALL = "1";
      } else {
        delete childEnv.RIMVIO_LOCAL_REAL;
        delete childEnv.RIMVIO_ALLOW_REAL_DESKTOP;
        delete childEnv.RIMVIO_ALLOW_REAL_FILES;
        delete childEnv.RIMVIO_ALLOW_REAL_INSTALL;
      }
      const child = spawn(nodeExe, [npxCli, "--yes", "tsx", found.script], {
        cwd: repoRoot,
        windowsHide: true,
        shell: false,
        env: childEnv,
      });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill();
        resolve({ ok: false, reason: "timeout" });
      }, childEnv.RIMVIO_LOCAL_REAL === "1" ? 480000 : 120000);
      child.stdout.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        resolve({ ok: false, reason: "bench_spawn_failed", detail: error.message });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        const start = stdout.indexOf("{");
        const end = stdout.lastIndexOf("}");
        let parsed = null;
        if (start >= 0 && end > start) {
          try {
            parsed = JSON.parse(stdout.slice(start, end + 1));
          } catch {
            parsed = null;
          }
        }
        resolve({
          ok: code === 0 && Boolean(parsed),
          code,
          result: parsed,
          stderr: stderr.slice(0, 400),
        });
      });
    });
  }

  ipcMain.handle("local-bench-run", async (_event, raw) => {
    const utterance = raw && typeof raw.utterance === "string" ? raw.utterance.trim() : "";
    if (!utterance || utterance.length > 400) return { ok: false, reason: "invalid_utterance" };
    const extra = { RIMVIO_LOCAL_UTTERANCE: utterance, RIMVIO_LOCAL_BENCH_OP: "" };
    if (raw.real === true) extra.RIMVIO_LOCAL_REAL = "1";
    return runLocalBench(extra);
  });

  ipcMain.handle("local-bench-status", async (_event, raw) => {
    const workflowId = raw && typeof raw.workflowId === "string" ? raw.workflowId.trim() : "";
    if (!/^wf_[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(workflowId)) {
      return { ok: false, reason: "invalid_workflow_id" };
    }
    return runLocalBench({ RIMVIO_LOCAL_BENCH_OP: "status", RIMVIO_LOCAL_WORKFLOW_ID: workflowId });
  });

  ipcMain.handle("workflow-control", async (_event, raw) => {
    const op = raw && typeof raw.op === "string" ? raw.op : "";
    const workflowId = raw && typeof raw.workflowId === "string" ? raw.workflowId : "";
    if (op !== "list" && !/^wf_[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(workflowId)) {
      return { ok: false, reason: "invalid_workflow_id" };
    }
    if (workflowId.includes("..") || workflowId.includes("/") || workflowId.includes("\\")) {
      return { ok: false, reason: "invalid_workflow_id" };
    }
    const base = (
      process.env.RIMVIO_DESKTOP_AGENT_URL ||
      process.env.RIMVIO_STUDIO_ORIGIN ||
      "http://127.0.0.1:3000"
    ).replace(/\/$/, "");
    try {
      const response = await fetch(`${base}/api/platform/workflow/control`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Renderer cannot set confirmSideEffectRetry or externalStateVerified.
        body: JSON.stringify({ op, workflowId }),
      });
      return await response.json();
    } catch (error) {
      return {
        ok: false,
        reason: "executor_unavailable",
        detail: error instanceof Error ? error.message : "fetch failed",
      };
    }
  });

  app.whenReady().then(() => {
    if (localBenchEnabled()) {
      showMainWindow();
      return;
    }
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

  app.on("activate", () => {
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
  if (process.env.RIMVIO_LOCAL_BENCH === "1") app.quit();
});
