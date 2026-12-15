# Phase 2.5 — Missing Capability Resolution & Action Acquisition

**Date:** 2026-12-15 (Asia/Seoul)

## Goal

When Hub Capability is missing: **detect gap → try Hub / Composition / Software / Action create → validate → optional Hub publish** — without a new Agent Runtime.  
**Acquisition ≠ user task completed.** **Hub publish ≠ auto Trusted.**

## Pre-impl

| Area | Finding |
|---|---|
| Capability miss | A2 hint only — no acquisition strategies |
| Studio Coding Agent | `draftGuideManifest` / publishReleasePackage reusable |
| A3 | `alternative_to` re-dispatch exists |
| Gap | No gap status enum, trust ledger, or Action create gate |

## Design

| Piece | Path |
|---|---|
| Gap detection | `capability-acquisition/gap.ts` |
| Resolve orchestrator | `capability-acquisition/resolve.ts` |
| Draft PDF merge | `draft-action.ts` + `pdf-merge-handler.ts` |
| Trust ledger | `trust-store.ts` (`draft→…→verified`; trusted not auto) |
| Hub Action | `capability.resolve` |

## Strategies (order)

1. Existing Hub Action  
2. Composition  
3. Local Runtime (honest defer)  
4. Software Acquisition (Phase 2.4)  
5. Action Creation (approve + validate + optional publish)

## Security

- No arbitrary generated code execution in Agent Core  
- Sandbox/fixture functional test before publish  
- `verification_missing` → do not execute  
- Version change does not inherit prior verification  

## Test

`npm run test:agent-phase25-capability-acquisition`
