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
});
