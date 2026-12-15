# P0 Agent Reliability Fix

**Date:** 2026-12-15 (Asia/Seoul)  
**Scope:** Audit P0 only — no new Agent Runtime · no Tauri · no new macOS Accessibility

## Done

| ID | Fix |
|---|---|
| **P0-1** | Companion `pc-run` → `POST /api/platform/agent/run` (`runProductAgent`); local-agent kept for paired browser |
| **P0-2** | `platforms` + host filter + utterance OS mismatch → failed/unsupported (no success) |
| **P0-3** | Need Matching Gate — Paint only if app named; mars rocket → miss; vague → miss |
| **P0-4** | `executionMode` / `dryRun` / `limitations` on run + API `honesty` + Agent Console banners |
| **P0-5** | Need-bound Composition (default max 1 Action; drop sector hitchhikers on stock-only) |

## Tests

`npm run test:agent-p0-reliability` · chained in `test:action-platform`

## Not claimed

- Real mspaint / real shutdown without gates  
- Companion without SaaS (`npm run dev`) for Product Agent HTTP  
- P1 Recovery · PG Hub SSOT · Accessibility

## Next (P1)

1. Compose recovery quality when verify fails without alternative edges  
2. Stock provider fail → never mark live success  
3. Desktop offline Agent entry (bundle) when SaaS down  
4. Stronger schema-producer need binding for multi-step file pipelines  
