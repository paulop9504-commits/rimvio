# Cross-Platform Desktop — Phase 2.3

**Date:** 2026-12-15 (Asia/Seoul)

## Goal

First Windows **multi-step file work pipeline** on the existing Agent Runtime / Hub path:

`Desktop → runProductAgent → Discovery → Composition → Permission → windows-local Hub Action → allowlisted CSV merge → xlsx → verify → Evidence → desktopContract`

No new Agent Core / Runtime / Tauri / macOS Accessibility.

## Pre-impl audit (summary)

| Area | Finding |
|---|---|
| Path | Companion `pc-run` → `/api/platform/agent/run` → `runProductAgent` (unchanged) |
| File Actions | `utility.write-text-file` (workspace text only); fixture `write_xlsx` builtins — **no CSV merge** |
| Excel | `buildXlsx` write-only; no CSV ingest; no re-read verify |
| Gaps | CSV list/read/merge, path allowlist write, overwrite gate, dry/fixture/real honesty for file work |
| Choice | One Hub Action `data.csv-merge-xlsx` with internal stages (not 9 micro-Actions) — Composition IO mapping is weak for multi-Action CSV pipelines |

## Hub Action

| Id | `data.csv-merge-xlsx` |
|---|---|
| Module | `lib/action-platform/csv-merge-xlsx.ts` + `hub-packages/csv-merge-xlsx.ts` |
| Stages | source → list → read → validate → merge → transform → xlsx → verify |
| Modes | dry_run · fixture · real (`RIMVIO_ALLOW_REAL_FILES=1` or `RIMVIO_ALLOW_REAL_DESKTOP=1` + option) |
| Security | `resolveSafePath` allowlist (+ `rimvio-csv-merge` tmp); overwrite needs `confirmOverwrite`; no delete; no free shell |

## Desktop

- `looksLikeCsvMergeWorkflow` + `approveDesktopCsvMergeOp`
- Shell shows `outputPath` when `completedForReal`

## Tests

```bash
npm run test:agent-phase23-windows-csv-xlsx
# optional live note: RIMVIO_CSV_MERGE_SMOKE=1
```

Regressions: phase21, phase22, p0, phase2 adapters.

## Not claimed

- Arbitrary disk outside allowlist
- Separate file.list / file.read Hub micro-Actions (logic lives inside this Action’s stages)
- macOS UI Automation / Tauri / new Runtime
