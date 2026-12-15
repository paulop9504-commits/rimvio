# Cross-Platform Desktop — Phase 0–1 Report

**Date:** 2026-12-15 (Asia/Seoul)  
**Scope:** Architecture docs + Electron macOS packaging targets. **No** `macos-local` Action Runtime. **No** Tauri.

## Phase 0 — done

- `HYBRID_PLATFORM.md` — three products (Web SaaS · Desktop Windows · Desktop macOS)
- Core vs OS Adapter responsibility table (ADR-045)
- Honesty: macOS UI Automation / Paint **not** claimed

## Phase 1 — done (config) / pending (Mac host)

| Item | Status |
|---|---|
| `build.mac` DMG + ZIP · `arm64` + `x64` | configured |
| Windows NSIS preserved (`dist` / `dist:win`) | preserved |
| Entitlements stub | `apps/pc-desktop/build/entitlements.mac.plist` |
| Shell: platform in `desktop-env` · darwin tray hide | shipped |
| Config smoke | `npm run test:desktop-macos-phase1` |
| Live macOS app launch / DMG produce | **requires macOS machine** — not claimed here |

## Intel vs Apple Silicon

Electron **35** supports both architectures. Phase 1 **targets both** in electron-builder.  
Live install + smoke on Intel Mac and Apple Silicon Mac remain **unverified** until a Mac CI/host runs `desktop:dist:mac` and `RIMVIO_DESKTOP_SMOKE=1`.

## Not in this drop

- `macos-local` adapter / Accessibility API
- Manifest `platforms` Discovery filter
- Code signing · notarization · Gatekeeper pass
- Claiming Local Terminal IPC works (still Phase 2)

## Next (Phase 2)

1. `macos-local` file/open allowlist adapter  
2. Manifest `platforms` tags + Discovery OS filter  
3. Hybrid FS/Terminal IPC approvals  
4. Mac host: produce DMG + smoke checklist (launch · UI · Local Hub · quit/reopen)
