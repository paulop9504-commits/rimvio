# Hybrid Platform — Phase 1 Report

**Date:** 2026-12-14  
**Goal:** SaaS + Windows Desktop share one product without discarding existing code.

> **Cross-platform follow-up:** Phase 0–1 (macOS Electron targets + architecture) — [`CROSS_PLATFORM_PHASE0_1.md`](./CROSS_PLATFORM_PHASE0_1.md) · SSOT [`HYBRID_PLATFORM.md`](./HYBRID_PLATFORM.md).

## Implemented

| Item | Detail |
|---|---|
| Architecture SSOT | `docs/action-platform/HYBRID_PLATFORM.md` |
| Runtime adapters | `lib/action-platform/hybrid/` — web · desktop · cloud · local_first |
| Local Hub store | `local-hub.ts` — personal/imported Action packages |
| Hybrid status API | `GET /api/platform/hybrid/status` |
| Hybrid UI | `/platform/hybrid` + nav **Desktop** |
| Electron Studio window | loads Next Studio URL; companion shell preserved |
| IPC bridge | `window.rimvioDesktop` — env, caps, openStudio, pickFolder, shortcut, sync status stub |
| Security baseline | contextIsolation · no nodeIntegration · sandbox |
| Installer | existing NSIS — desktop + start menu shortcuts renamed **Rimvio** |
| Scripts | `npm run desktop:dev` · `desktop:studio` · `desktop:dist` · `test:hybrid-platform` |

## Modified / added files (high level)

- `apps/pc-desktop/src/main.cjs`, `preload.cjs`, `package.json`, `scripts/start-studio.mjs`
- `lib/action-platform/hybrid/**`
- `app/platform/hybrid/page.tsx`, `app/api/platform/hybrid/status/route.ts`
- `components/action-platform/hybrid-status.tsx`, `platform-nav.tsx`
- `package.json` scripts
- docs: `HYBRID_PLATFORM.md`, this report

## How to run

```bash
# Terminal A — SaaS
npm run dev

# Terminal B — Desktop Studio window
npm run desktop:studio
```

Companion PC shell (pairing agent): `npm run desktop:dev`  
Windows installer: `npm run desktop:dist`

## Tests

```bash
npm run test:hybrid-platform
npm run test:action-platform
```

## Not finished (honest)

| Phase | Missing |
|---|---|
| 2 | Full local terminal/build IPC, workspace FS sandbox, keytar secrets |
| 3 | Selective Cloud↔Local sync UI + conflict resolution |
| 4 | Desktop-only coding loop wiring beyond shared SaaS modules |
| 5 | Offline UX polish · production update channel verification |

Local terminal capability is **declared** on Desktop adapter but Electron returns `available: false` until Phase 2 IPC lands — UI must not claim terminal works yet.
