# Phase 2.7 — Capability Acquisition Engine

**Date:** 2026-12-15 (Asia/Seoul)

Extends Phase 2.5 `resolveCapabilityAcquisition`. Same Agent path. No second runtime and no free-form code executor.

## Decision order

Existing Hub match → reuse. Multiple matches → compose. Software-shaped gap → software discovery (install is not the task). Paint and CSV gaps point at `desktop.paint-draw` and `data.csv-merge-xlsx` and do not generate a second core. PDF merge with no Action may generate the existing audited template. Vague requests ask for input instead of codegen. Missing verification blocks execution.

## Generation

The only generated body is a contract probe (`files` array → count). It is scanned for shell, `fs`, `require`, PowerShell, and registry writes. The PDF merge handler remains the Phase 2.5 template. A failed contract can be replaced up to 2 times; the parent version hash is kept. A security failure is not repaired into a weaker policy.

## Verification and trust

`evaluateCandidate` can reach `SANDBOX_VERIFIED` inside `node:vm`. That is not an OS sandbox and is not `REAL_ENVIRONMENT_VERIFIED`. Quality points are the security scan, the independent count check, and the isolation disclosure. Security risk is separate: a forbidden source blocks registration even if other checks exist. Publish still requires the Phase 2.5 approval flags. Generated actions are not chosen when a known package id exists.

## UI

Desktop chip can show `engineDecision` and `verificationLevel` from `capability.resolve`.

## Not claimed

Live Windows acquisition smoke, LLM-authored handlers, OS-level sandbox, automatic trusted elevation.

## Test

`npm run test:agent-phase27-capability-engine`

Phase 2.5 `npm run test:agent-phase25-capability-acquisition` must still pass.
