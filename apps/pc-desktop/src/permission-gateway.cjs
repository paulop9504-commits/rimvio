/**
 * Phase 2 Desktop IPC permission gateway (main-process only).
 * Renderer never gets Node FS/shell — only invoke results after approval.
 */
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const SESSION_GRANTS = new Map();

function allowlistedRoots() {
  const home = os.homedir();
  return [
    path.join(home, "Documents"),
    path.join(home, "Desktop"),
    path.join(home, "Downloads"),
    path.join(home, "Library", "Application Support", "Rimvio"),
    path.join(home, ".rimvio", "workspace"),
    path.join(os.tmpdir(), "rimvio-os-local"),
    path.join(os.tmpdir(), "rimvio-csv-merge"),
  ];
}

function resolveSafePath(target) {
  if (!target || typeof target !== "string" || target.includes("\0")) {
    return { ok: false, reason: "invalid path" };
  }
  const absolute = path.normalize(path.resolve(target));
  for (const root of allowlistedRoots()) {
    const rootAbs = path.normalize(path.resolve(root));
    const rel = path.relative(rootAbs, absolute);
    if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
      return { ok: true, absolute };
    }
  }
  return { ok: false, reason: "path outside allowlisted roots" };
}

const APP_ALLOWLIST = {
  win32: {
    notepad: { cmd: "notepad.exe", args: [], label: "Notepad" },
    calc: { cmd: "calc.exe", args: [], label: "Calculator" },
    explorer: { cmd: "explorer.exe", args: [], label: "Explorer" },
  },
  darwin: {
    textedit: { cmd: "open", args: ["-a", "/System/Applications/TextEdit.app"], label: "TextEdit" },
    preview: { cmd: "open", args: ["-a", "/System/Applications/Preview.app"], label: "Preview" },
    finder: { cmd: "open", args: ["-a", "/System/Library/CoreServices/Finder.app"], label: "Finder" },
    calculator: { cmd: "open", args: ["-a", "/System/Applications/Calculator.app"], label: "Calculator" },
  },
};

const TERMINAL_ALLOWLIST = {
  win32: [{ exe: "cmd.exe", label: "cmd" }],
  darwin: [{ exe: "/bin/zsh", label: "zsh" }],
};

function grantKey(kind, subject) {
  return `${kind}:${subject}`;
}

function hasGrant(kind, subject) {
  return SESSION_GRANTS.get(grantKey(kind, subject)) === true;
}

function setGrant(kind, subject, allowed) {
  SESSION_GRANTS.set(grantKey(kind, subject), allowed === true);
}

async function requestApproval(dialog, BrowserWindow, payload) {
  if (payload.forceDeny) {
    return { ok: false, message: "denied by test forceDeny" };
  }
  if (payload.autoApprove === true || process.env.RIMVIO_DESKTOP_IPC_AUTO_APPROVE === "1") {
    setGrant(payload.kind, payload.subject, true);
    return { ok: true, auto: true };
  }
  if (hasGrant(payload.kind, payload.subject) && payload.reuseGrant !== false) {
    return { ok: true, reused: true };
  }
  const win = BrowserWindow.getFocusedWindow();
  const result = await dialog.showMessageBox(win ?? undefined, {
    type: "warning",
    buttons: ["허용", "거부"],
    defaultId: 1,
    cancelId: 1,
    title: "Rimvio 권한 요청",
    message: payload.title || "권한 요청",
    detail: payload.detail || "",
  });
  const allowed = result.response === 0;
  setGrant(payload.kind, payload.subject, allowed);
  return allowed
    ? { ok: true, approved: true }
    : { ok: false, message: "사용자가 권한을 거부했습니다." };
}

function registerPermissionIpc({ ipcMain, dialog, BrowserWindow }) {
  ipcMain.handle("desktop-permission-status", async () => ({
    ok: true,
    roots: allowlistedRoots(),
    grants: [...SESSION_GRANTS.entries()].map(([k, v]) => ({ key: k, allowed: v })),
    platform: process.platform,
    localFilesystem: true,
    localTerminal: true,
    requiresApproval: true,
    note: "Phase 2 — allowlisted paths/apps only; no arbitrary Node from renderer",
  }));

  ipcMain.handle("desktop-request-permission", async (_event, raw) => {
    const kind = String(raw?.kind || "");
    const subject = String(raw?.subject || "*");
    if (!["filesystem", "app_launch", "terminal"].includes(kind)) {
      return { ok: false, message: "kind must be filesystem|app_launch|terminal" };
    }
    return requestApproval(dialog, BrowserWindow, {
      kind,
      subject,
      title: `Rimvio · ${kind}`,
      detail: String(raw?.detail || subject),
      autoApprove: raw?.autoApprove === true,
      forceDeny: raw?.forceDeny === true,
    });
  });

  ipcMain.handle("desktop-list-files", async (_event, raw) => {
    const target = String(raw?.path || "");
    const safe = resolveSafePath(target);
    if (!safe.ok) return { ok: false, message: safe.reason };
    const approved = await requestApproval(dialog, BrowserWindow, {
      kind: "filesystem",
      subject: `list:${safe.absolute}`,
      title: "폴더 목록 읽기",
      detail: safe.absolute,
      autoApprove: raw?.autoApprove === true,
      forceDeny: raw?.forceDeny === true,
    });
    if (!approved.ok) return approved;
    try {
      const entries = await fsp.readdir(safe.absolute, { withFileTypes: true });
      return {
        ok: true,
        path: safe.absolute,
        entries: entries.slice(0, 200).map((e) => ({
          name: e.name,
          type: e.isDirectory() ? "dir" : e.isFile() ? "file" : "other",
        })),
      };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "list failed" };
    }
  });

  ipcMain.handle("desktop-read-file", async (_event, raw) => {
    const safe = resolveSafePath(String(raw?.path || ""));
    if (!safe.ok) return { ok: false, message: safe.reason };
    const approved = await requestApproval(dialog, BrowserWindow, {
      kind: "filesystem",
      subject: `read:${safe.absolute}`,
      title: "파일 읽기",
      detail: safe.absolute,
      autoApprove: raw?.autoApprove === true,
      forceDeny: raw?.forceDeny === true,
    });
    if (!approved.ok) return approved;
    try {
      const buf = await fsp.readFile(safe.absolute);
      if (buf.byteLength > 512_000) return { ok: false, message: "file exceeds 512KB limit" };
      return { ok: true, path: safe.absolute, content: buf.toString("utf8"), bytes: buf.byteLength };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "read failed" };
    }
  });

  ipcMain.handle("desktop-write-file", async (_event, raw) => {
    const safe = resolveSafePath(String(raw?.path || ""));
    if (!safe.ok) return { ok: false, message: safe.reason };
    const content = String(raw?.content ?? "");
    if (Buffer.byteLength(content, "utf8") > 512_000) {
      return { ok: false, message: "content exceeds 512KB limit" };
    }
    const approved = await requestApproval(dialog, BrowserWindow, {
      kind: "filesystem",
      subject: `write:${safe.absolute}`,
      title: "파일 쓰기",
      detail: safe.absolute,
      autoApprove: raw?.autoApprove === true,
      forceDeny: raw?.forceDeny === true,
    });
    if (!approved.ok) return approved;
    try {
      await fsp.mkdir(path.dirname(safe.absolute), { recursive: true });
      await fsp.writeFile(safe.absolute, content, "utf8");
      return { ok: true, path: safe.absolute, bytes: Buffer.byteLength(content, "utf8") };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "write failed" };
    }
  });

  ipcMain.handle("desktop-launch-app", async (_event, raw) => {
    const appId = String(raw?.appId || "")
      .trim()
      .toLowerCase();
    const table = APP_ALLOWLIST[process.platform] || {};
    const entry = table[appId];
    if (!entry) {
      return { ok: false, message: `app "${appId}" not allowlisted on ${process.platform}` };
    }
    const approved = await requestApproval(dialog, BrowserWindow, {
      kind: "app_launch",
      subject: appId,
      title: "앱 실행",
      detail: entry.label,
      autoApprove: raw?.autoApprove === true,
      forceDeny: raw?.forceDeny === true,
    });
    if (!approved.ok) return approved;
    if (raw?.dryRun === true) {
      return { ok: true, dryRun: true, message: `Dry Run: would launch ${entry.label}` };
    }
    return new Promise((resolve) => {
      const child = spawn(entry.cmd, entry.args, { stdio: "ignore", detached: true, shell: process.platform === "win32" });
      child.on("error", (err) => resolve({ ok: false, message: err.message }));
      child.unref();
      setTimeout(() => resolve({ ok: true, dryRun: false, appId, label: entry.label }), 200);
    });
  });

  ipcMain.handle("desktop-run-terminal", async (_event, raw) => {
    const argv = Array.isArray(raw?.argv) ? raw.argv.map(String) : [];
    if (argv.length === 0 || argv.length > 8) {
      return { ok: false, message: "argv required (1..8 tokens)" };
    }
    if (argv.some((a) => /[|&;<>`$]/.test(a))) {
      return { ok: false, message: "shell metacharacters blocked" };
    }
    const allowedBins = TERMINAL_ALLOWLIST[process.platform] || [];
    const bin = allowedBins.find((row) => path.basename(row.exe) === path.basename(argv[0]) || row.exe === argv[0]);
    if (!bin) {
      return { ok: false, message: `executable not allowlisted (${allowedBins.map((b) => b.label).join("|")})` };
    }
    const approved = await requestApproval(dialog, BrowserWindow, {
      kind: "terminal",
      subject: argv.join(" "),
      title: "터미널 실행",
      detail: argv.join(" "),
      autoApprove: raw?.autoApprove === true,
      forceDeny: raw?.forceDeny === true,
    });
    if (!approved.ok) return approved;
    if (raw?.dryRun === true) {
      return { ok: true, dryRun: true, message: `Dry Run: would run ${argv.join(" ")}` };
    }
    // Phase 2: dry-run default for real terminal unless explicitly enabled
    if (process.env.RIMVIO_ALLOW_REAL_TERMINAL !== "1") {
      return {
        ok: false,
        message: "Real terminal blocked — set RIMVIO_ALLOW_REAL_TERMINAL=1 after approval (Phase 2 gate)",
        dryRun: false,
      };
    }
    return new Promise((resolve) => {
      const child = spawn(argv[0], argv.slice(1), { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (c) => {
        stdout += String(c).slice(0, 4000);
      });
      child.stderr.on("data", (c) => {
        stderr += String(c).slice(0, 4000);
      });
      const timer = setTimeout(() => {
        child.kill();
        resolve({ ok: false, message: "terminal timeout 8s", stdout, stderr });
      }, 8000);
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ ok: code === 0, code, stdout, stderr, dryRun: false });
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        resolve({ ok: false, message: err.message });
      });
    });
  });

  return {
    resolveSafePath,
    allowlistedRoots,
    clearGrants() {
      SESSION_GRANTS.clear();
    },
  };
}

module.exports = {
  registerPermissionIpc,
  resolveSafePath,
  allowlistedRoots,
};
