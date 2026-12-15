# Cross-Platform Desktop — Phase 2 + 2.1 + 2.2

**Date:** 2026-12-15 (Asia/Seoul)

## Phase 2 (prior)

- `lib/action-platform/os-local/**` — `macos-local` allowlisted FS/app (Accessibility not claimed)
- Manifest `platforms` + Discovery/Execute OS filter
- Electron `permission-gateway.cjs`
- Test: `test-agent-phase2-cross-platform`

## Phase 2.1 — Windows Desktop Agent reliability

| Item | Detail |
|---|---|
| Ingress | Companion `pc-run` → `runProductAgent`; destructive shutdown approval dialog |
| Contract | `desktopContract`: `executionMode` real\|dry-run\|fixture · `operationStatus` · `completedForReal` |
| Overmatch | Need gate: mars rocket / rocket report / bare excel analyze |
| UI | Console + companion show mode/op — simulated ≠ real-completed |
| Test | `npm run test:agent-phase21-windows-reliability` |

## Phase 2.2 — Windows Paint real (mspaint + UI Interact)

| Item | Detail |
|---|---|
| Adapter | `lib/action-platform/windows-ui-interact.ts` — allowlisted Paint strokes only (not Agent Runtime) |
| Real path | blank BMP → `mspaint.exe` → UI mouse strokes → Evidence BMP verify + Desktop copy |
| Honesty | dry-run / env-off → simulated; UI fail → `accepted=false` (never claim drawn); `completedForReal` only real+verified+UI |
| Desktop IPC | `approveDesktopPaintOp` before `allowRealDesktop`; still needs `RIMVIO_ALLOW_REAL_DESKTOP=1` |
| Test | `npm run test:agent-phase22-windows-paint-real` |
| Live smoke | `RIMVIO_PAINT_UI_SMOKE=1` (win32 only) — optional operator gate |

### Path

```
Desktop UI → Electron IPC (pc-run) → paint approval dialog
  → POST /api/platform/agent/run (allowRealDesktop if env)
  → runProductAgent → Discovery → desktop.paint-draw
  → windows-paint real → windows-ui-interact → verify BMP → Evidence → contract
```

### Env

- `RIMVIO_PC_RUN_MODE=hybrid|agent|local`
- `RIMVIO_DESKTOP_IPC_AUTO_APPROVE=1` (tests)
- `RIMVIO_ALLOW_REAL_SHUTDOWN=1` / `RIMVIO_ALLOW_REAL_DESKTOP=1` (real OS only)
- `RIMVIO_PAINT_UI_SMOKE=1` (optional live mspaint smoke)

## Phase 2.3 — CSV→Excel file workflow

See **`CROSS_PLATFORM_PHASE2_3.md`**. Hub Action `data.csv-merge-xlsx` (allowlisted CSV merge + verify). Test: `npm run test:agent-phase23-windows-csv-xlsx`.

## Phase 2.4 — Software Discovery & Safe Installation

See **`CROSS_PLATFORM_PHASE2_4.md`**. Hub Action `software.discover-install` (curated catalog + winget; install ≠ task done). Test: `npm run test:agent-phase24-software-install`.

## Phase 2.5 — Capability Resolution & Action Acquisition

See **`CROSS_PLATFORM_PHASE2_5.md`**. Hub Action `capability.resolve` (gap → Hub/Compose/Software/Action create; publish ≠ trusted). Test: `npm run test:agent-phase25-capability-acquisition`.

## Not claimed

- Live mspaint / real shutdown / arbitrary disk without gates
- macOS Accessibility UI Automation
- Tauri / new Agent Runtime
- Pixel-perfect art or Save-dialog locale reliability (Evidence BMP is Node-verified)
