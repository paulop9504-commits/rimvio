# Main Agent Core + Hub Action (codebase-aligned)

**Status:** Locked design · maps proposed architecture → **existing** Rimvio modules  
**Cloud:** Vercel / Supabase live apply **deferred** (file SSOT only)  
**Parent law:** ADR-045 One Agent Runtime · [`AGENT_HUB_RUNTIME.md`](./AGENT_HUB_RUNTIME.md) · [`PRODUCT_ARCHITECTURE.md`](./PRODUCT_ARCHITECTURE.md)

> **Main Agent Core** = 능력을 소유하지 않고 Hub에서 **발견·조합·실행·검증**하는 공통 엔진.  
> **Hub** = Action / Data / Knowledge / Composite를 **등록·버전·검색**하는 공급면.  
> Core를 바꾸지 않고 Hub Resource를 추가하면 Agent 수행 능력이 확장되어야 한다.

## 1. Do not invent parallel packages

| Proposed noun | Implement as… | Never |
|---|---|---|
| Intent Analyzer | stage / `parseIntent` / NL pipeline | `lib/intent-analyzer` |
| Task Planner | Composition plan + Goal State / judgment | peer Planner Runtime |
| Resource Discovery | `lib/resource-discovery` + `discovery.ts` | second search SSOT |
| Composition Engine | `lib/resource-composition` | new DAG OS |
| Policy & Permission | `authorizeAction` + `platform-security` | Creator-owned privilege escalation |
| Execution Coordinator | `executeCompositionPlan` → `executeAction` | second Agent Runtime |
| Verification | Runtime rules + workstream verify | “성공했다고 말함” |
| Recovery Manager | Manifest `recovery` + composition alternatives | domain-hardcoded recoveries |
| Desktop/Browser Runtime | Action Runtime **adapters** | `*-agent-runtime` package |

**ADR-045:** OS spine entry = `enterRimvioAgentRuntime` / `beginAgentProductTurn`.  
Hub path today = `runProductAgent` (Discover→Compose→Runtime). Convergence is planned (Phase B) — do not ship a third loop.

## 2. Existing wire map

```text
UI (Chat · /platform/agent · Studio · Desktop)
        ↓
runProductAgent  ──(Phase B)──► enterRimvioAgentRuntime
        │
        ├─ Intent      discovery.parseIntent · (product) compile-nl-intent
        ├─ Plan        intent.tasks · composeFromDiscovery
        ├─ Discovery   resource-discovery/search · action-platform/discovery
        ├─ Compose     resource-composition/* (DAG · I/O · evidence)
        ├─ Policy      authorizeAction · actor-guard · visibility
        ├─ Execute     executeAction (fixture | api slice | windows-local)
        ├─ Verify      verification.rules → Evidence
        └─ Recover     recovery.maxAttempts · alternatives (thin)
        ↓
Hub Registry (files)
  ACTION_PLATFORM_ROOT / resource-pools / unified-resources / data-pool
```

| Module | Code today | Status |
|---|---|---|
| Intent | `lib/action-platform/discovery.ts` | PARTIAL (regex MVP) |
| Planner | `composer.ts` · `resource-composition/compose.ts` | PARTIAL |
| Discovery | `lib/resource-discovery/*` · `discovery.ts` | COMPLETE (files) |
| Composition | `lib/resource-composition/*` | COMPLETE (P1 files) |
| Policy | `runtime.authorizeAction` · `lib/platform-security` | PARTIAL |
| Execution | `runtime.ts` · `runtime-handlers.ts` | PARTIAL adapters |
| Verification | Manifest rules + evidence | COMPLETE (file) |
| Recovery | retry + alternatives | PARTIAL |
| Registry | `registry.ts` · pools · unified | COMPLETE (file) |
| Evidence | `evd_*` · `cev_*` | COMPLETE (file) |
| Postgres Hub | 081–083 dual-write | DEFERRED (INACTIVE / unpaid) |

## 3. Action contract (TypeScript — extend Manifest, do not fork)

Role tags classify **job shape**. Type remains `Action`; role is metadata.

```ts
/** Hub Action role tag — not a separate resource type. */
export type ActionRole =
  | "data_access"
  | "transform"
  | "compute"
  | "create"
  | "interact"
  | "verify"
  | "recover";

// On ActionManifest (shipped field):
//   role?: ActionRole;   // optional → inferred from category/tags when absent
```

Wire today:

- Schema: `lib/action-platform/types.ts` · validate in `validate.ts`
- Discovery may boost role match (intent → preferred roles)
- Composition steps keep `consumeMode`; role informs ranking, not a second ID space

**Execution identity:** always `resourceId` + `version` (Manifest `id`@`version`). Never execute by display name alone.

## 4. Agent loop (Hub MVP — already the product law)

```text
User Request
  → Intent
  → Plan (soft graph)
  → Hub Discovery (score · executable · schema)
  → Suitable? ──no──► Capability Miss Evidence + honest message (no invent)
  → Composition (DAG · I/O)
  → Policy / Approval
  → Runtime execute
  → Verification
  → Evidence + Outcome
  → fail? Recovery (retry / alternative) or report
```

**Hard rule:** Hub에 없으면 없는 것이다. LLM이 Action/listing을 발명하지 않는다.  
Product/Service는 recommend/inquire만 (checkout 금지).

## 5. Registry (file now → Postgres later)

| Concern | File SSOT now | PG later (deferred) |
|---|---|---|
| Action packages | `ACTION_PLATFORM_ROOT` + registry | `hub_resources` / action_platform_* |
| Versions | version folders / passport | `hub_resource_versions` |
| Relations | `hub-resource-relations.json` | `hub_resource_relations` |
| Evidence | `evidence/` · `composition-evidence/` | 082 tables |
| Embeddings | bag-hash local | pgvector (MISSING) |

Do **not** delete file catalogs when PG returns.

## 6. Runtime adapters (Action Runtime ≠ Agent OS)

| Adapter | MVP | Notes |
|---|---|---|
| `fixture` | shipped | commerce / sector briefs |
| `api` | thin (stock quote) | expand without new Runtime package |
| `windows-local` | shutdown + Paint (gated) | Windows-only Hub packages — not macOS |
| `macos-local` | allowlisted FS/app (Phase 2) | Accessibility UI Automation **not** claimed · live ops need darwin |
| `file` / `code` | shipped (sandbox) | workspace file · vm sandbox |
| `browser` | Studio Playwright sessions | not general Hub Action path yet |

Paint rocket demo = Hub Actions (`desktop.*`) + Desktop adapter — **Core에 로켓 그리기 하드코딩 금지**.

## 7. Implementation order (offline-first)

| Phase | Deliverable | Done when |
|---|---|---|
| **A0** | This doc + `ActionRole` on Manifest | ✅ validate + builtins tagged |
| **A1** | Discovery ranks by role + schema + quality | ✅ role boost (empty preferred when no signal) |
| **A2** | Capability miss → structured “needed schema” evidence | ✅ `capability-miss.ts` + Evidence `capabilityNeed` |
| **A3** | Recovery: alternative_to re-dispatch once | ✅ post-verify once in `executeCompositionPlan` |
| **A4** | One new Hub Action without Core id hardcode | ✅ HUB_EXTENSIBILITY_E2E green |
| **B** | `runProductAgent` → spine ingress | ✅ `SPINE_LEGACY_INGRESS` + `spineIngressFromLegacy("action-platform")` |
| **P1** | IntentPlan · Task Graph · Need bind · Loop · replan 1틱 | ✅ see § Phase 1 below |
| **C** | Postgres dual-write live | after Supabase restore (deferred) |
| **D** | Desktop Interact Action (Paint) | separate Hub package |

## Phase 1 status (2026-12-14 Asia/Seoul)

Shipped **in place** (no `src/agent/`, no new Runtime):

| Item | Implementation |
|---|---|
| IntentPlan | `discovery.parseIntent` — goal · tasks · needs · outputs · constraints · successCriteria · preferredRoles; `looksLikeInventedActionId` guard |
| Task Graph | `resource-composition/task-graph.ts` — unbound skeleton + annotate/bind/stamp versions |
| Need → Hub bind | Discovery hits → `resourceId@version` on Composition steps (`bindingStatus`) |
| Agent Loop | `runProductAgent` phases: spine → intent → plan → discover → **bind** → compose → execute → verify → outcome · **replan** (max 1, no destructive) |
| Evidence / miss | A2 capability miss + composition evidence unchanged; unbound invoke fails validation |
| Tests | `scripts/test-agent-phase1-intent-loop.ts` · still `test-agent-hub-a2-a3-spine` |

**Out of Phase 1:** PG Action registry live · Code/Desktop/Browser adapters · Paint Hub Action · multi-tick Reflection.

## Phase 2 status (2026-12-14 Asia/Seoul)

| Item | Status |
|---|---|
| Schema ranking | ✅ `discovery-schema.ts` → boost in `rankCatalog` |
| File Runtime adapter | ✅ `adapter: "file"` + `write_workspace_file` sandbox |
| Code Runtime adapter | ✅ `adapter: "code"` (invoke_registered only) |
| Desktop Interact Hub package | ✅ `hub-packages/desktop-paint-draw` — Discovery bind, no Core id |
| File write Hub package | ✅ `hub-packages/file-write` |
| PG Action dual-write | ✅ `syncActionManifestToPostgres` on publish · **live BLOCKED** (project INACTIVE) |
| Tests | ✅ `scripts/test-agent-phase2-adapters.ts` |

**Still deferred (pre-P3):** real OS Paint automation · free-form code sandbox · PG live list/get SSOT.

## Phase 3 status (2026-12-14 Asia/Seoul)

| Item | Status |
|---|---|
| Paint OS interact | ✅ `windows-paint.ts` + `windows-ui-interact.ts` — dry-run default; real = `allowRealDesktop` + `RIMVIO_ALLOW_REAL_DESKTOP=1` → mspaint + UI strokes + Evidence BMP (Phase 2.2) |
| CSV→Excel workflow | ✅ Hub `data.csv-merge-xlsx` — allowlisted CSV merge + xlsx verify; dry/fixture/real honesty (Phase 2.3) |
| Software acquire | ✅ Hub `software.discover-install` — curated catalog + winget; approval; detection/verification/launch smoke are separate from the user task (Phase 2.4 / 2.6) |
| Capability acquire | ✅ Hub `capability.resolve` — gap strategies + Action draft/validate/publish; trust ledger (Phase 2.5) |
| Code sandbox | ✅ `code-sandbox.ts` + Hub `utility.code-sandbox` (vm, forbid require/fs/process) |
| PG Action list/get | ✅ `action-registry-pg.ts` wired into registry; **live BLOCKED** (INACTIVE / no service_role) — file fallback |
| Tests | ✅ `scripts/test-agent-phase3-paint-sandbox-pg.ts` |

**Honest gap:** Supabase project still INACTIVE — PG SSOT cannot be live-verified until billing restore + service_role.

## 8. Cursor implementation prompts (copy)

### A0 — Role tags
```text
Extend ActionManifest with optional role: ActionRole.
Infer default from category/tags when missing.
Tag builtins. Update validate.ts. No new Runtime package.
File SSOT only.
```

### A2 — Capability miss honesty
```text
When Discovery returns zero executable Actions for a Hub intent,
call recordCapabilityMiss with required intent/domain/output hints.
Agent message must not invent Action ids or claim success.
Reuse existing evidence store.
```

### B — Spine convergence
```text
Wire runProductAgent body to enterRimvioAgentRuntime OR document Hub-only
exception in ADR-045 follow-up. Do not create lib/*-agent-runtime.
Preserve composition → executeAction path as Executor capability.
```

## 9. Design principles (fixed)

1. Core에 특정 업무 완성 능력 하드코딩 금지  
2. 업무 능력 = Hub Resource  
3. 공통 실행 계약 (Manifest)  
4. 실행 키 = id@version  
5. Single + Composite 지원  
6. 검증 + Evidence 필수  
7. 실패 시 alternative / recovery  
8. 없는 능력 = miss (거짓말 금지)  
9. Resource 추가 → 능력 확장, Core 무변경  
10. 위험 실행 = 승인 없이 금지  

## 10. Related docs

- [`AGENT_HUB_RUNTIME.md`](./AGENT_HUB_RUNTIME.md)  
- [`HUB_EXTENSIBILITY_E2E.md`](./HUB_EXTENSIBILITY_E2E.md)  
- [`../adr/045-one-agent-runtime.md`](../adr/045-one-agent-runtime.md)  
- [`../IMPLEMENTATION_AUDIT.md`](../IMPLEMENTATION_AUDIT.md)  
