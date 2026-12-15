# Cross-Platform Desktop — Phase 2.4 Software Discovery & Safe Installation

**Date:** 2026-12-15 (Asia/Seoul)

## Goal

Curated **Software Discovery → user approval → safe download/verify → winget install → probe**, on the existing `runProductAgent` path.  
**Install ≠ user work completed** (`userTaskCompleted` always false for this Action).

## Pre-impl audit

| Area | Finding |
|---|---|
| Capability miss | Suggests Hub Action publish only — no software acquire |
| Download/install | None (Hub “install” = package interpreter install) |
| Permission Gateway | FS/app/terminal allowlists — no software install dialog |
| Choice | Curated catalog + winget; **no** arbitrary web-scrape URL auto-install |

## Design

| Piece | Location |
|---|---|
| Software Manifest / Registry | `lib/action-platform/software/*` (separate from Action Registry) |
| Catalog | Shotcut, GIMP, 7-Zip, SumatraPDF, Blender |
| Hub Action | `software.discover-install` |
| Desktop | `approveSoftwareInstallOp` + `RIMVIO_ALLOW_REAL_INSTALL=1` |

## Security

- HTTPS + host allowlist per package
- SHA-256 when `hashPolicy=require` / expected hash set
- HTML download pages blocked
- No UAC bypass; no free-form shell
- `confirmInstall` required for real
- Unverified trust → blocked

## Modes

| Mode | Behavior |
|---|---|
| dry-run | Candidates + plan; no download/install; `completedForReal=false` |
| fixture | Catalog simulation |
| real | winget after approval + env; re-probe install (exit code alone insufficient) |

## Test

`npm run test:agent-phase24-software-install`

## Not claimed

- Full video/image edit after install (needs later UI Automation Action)
- Arbitrary internet search → install
- macOS / Tauri / new Agent Runtime
