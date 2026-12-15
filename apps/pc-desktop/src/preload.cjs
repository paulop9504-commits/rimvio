const { contextBridge, ipcRenderer } = require("electron");

/** Companion PC bridge (existing). */
contextBridge.exposeInMainWorld("rimvioPc", {
  snapshot: () => ipcRenderer.invoke("pc-snapshot"),
  openRimvio: () => ipcRenderer.invoke("pc-open-rimvio"),
  run: (text) => ipcRenderer.invoke("pc-run", text),
});

/** Hybrid Desktop bridge for shared Next.js UI. */
contextBridge.exposeInMainWorld("rimvioDesktop", {
  environment: "desktop",
  online: true,
  mode: "companion",
  getEnvironment: () => ipcRenderer.invoke("desktop-env"),
  getCapabilities: () => ipcRenderer.invoke("desktop-capabilities"),
  openStudio: () => ipcRenderer.invoke("desktop-open-studio"),
  openCompanion: () => ipcRenderer.invoke("desktop-open-companion"),
  openPath: (target) => ipcRenderer.invoke("desktop-open-path", target),
  pickFolder: () => ipcRenderer.invoke("desktop-pick-folder"),
  createDesktopShortcut: () => ipcRenderer.invoke("desktop-create-shortcut"),
  getSyncStatus: () => ipcRenderer.invoke("desktop-sync-status"),
  /** Phase 2 — permissioned local ops (main process only). */
  getPermissionStatus: () => ipcRenderer.invoke("desktop-permission-status"),
  requestPermission: (payload) => ipcRenderer.invoke("desktop-request-permission", payload),
  listFiles: (payload) => ipcRenderer.invoke("desktop-list-files", payload),
  readFile: (payload) => ipcRenderer.invoke("desktop-read-file", payload),
  writeFile: (payload) => ipcRenderer.invoke("desktop-write-file", payload),
  launchApp: (payload) => ipcRenderer.invoke("desktop-launch-app", payload),
  runTerminal: (payload) => ipcRenderer.invoke("desktop-run-terminal", payload),
  workflowControl: (payload) => ipcRenderer.invoke("workflow-control", payload),
  localBenchRun: (utterance, real) =>
    ipcRenderer.invoke("local-bench-run", { utterance, real: real === true }),
  localBenchStatus: (workflowId) => ipcRenderer.invoke("local-bench-status", { workflowId }),
});
