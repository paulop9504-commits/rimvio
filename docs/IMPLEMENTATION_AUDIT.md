# Rimvio Implementation Audit

**Date:** 2026-12-14 (Asia/Seoul)  
**Checkpoint:** `git tag checkpoint/pre-p0-hub-pg` (`ef0aa6ea`)  
**Method:** code + existing tests. Live Playwright and live Supabase apply were **not** claimed.

## Storage (runtime SSOT today)

| Store | Path / origin | Used by | Status |
|-------|----------------|---------|--------|
| ACTION_PLATFORM_ROOT | `data/action-platform` or env | Actions, Studio projects, unified-resources, evidence | COMPLETE (files) |
| DATA_POOL_ROOT | `data/data-pool` or env | Facts, ingest, workspace packages | COMPLETE (files) |
| Data Pool Original≠Canonical | write-once blobs/raw · `layers` projection API | Workspace + Agent Access | COMPLETE (files) |
| Resource Pools catalog | `ACTION_PLATFORM_ROOT/resource-pools/{pool}/{id}/{version}.json` | Hub library | COMPLETE (files) |
| Unified resources | `ACTION_PLATFORM_ROOT/unified-resources/{id}.json` | My Resources | COMPLETE (files) |
| Postgres 079/080 | `action_platform_*`, `dp_*` | **Not wired** in app stores | MISSING (schema only) |
| Postgres 077 agent_platform_* | capabilities / goal_state | PARTIAL (durable-store when service role) | PARTIAL |
| Auth / RLS | peers, market, vault, etc. | Globe/consumer | COMPLETE for those domains |
| Hub platform RLS (P4) | 081–083 deny-by-default · Discovery visibility · publish actor guard | Hub / Data Pool / Action | COMPLETE (SQL + file guards; live PG apply = #8) |
| pgvector | no migration enables it | Hub semantic search | MISSING |

## Routes (selected)

See also product audit canvas. Classification:

- **COMPLETE:** `/`, `/peers`, `/now`, `/platform/agent`, `/platform/studio`, `/platform/studio/:id`, `/hub/resources*`
- **PARTIAL:** `/hub` (Dev Hub), `/hub/data`, `/platform/hub`, Formula tab
- **COMPLETE (P3 #3):** Studio Ontology — SVG CRUD (add/edit/delete entity·relation, drag persist, validate, publish)
- **MOCK / shell:** Studio Simulation engine (explicit MISSING)
- **PARTIAL (P2):** Studio Explore rail, ⌘K search API, Validation/Evidence/Publish Gate/Versions/Dependencies/Deployments panels
- **COMPLETE (P3 #4):** Studio Composer free-form DAG graph (add/connect/delete/drag, validate, dry-run)
- **COMPLETE (P3):** `/hub/creator/*` local native (iframe removed)
- **PARTIAL (P4 smoke + vertical):** `e2e/hub-creator-studio-smoke.spec.ts` + `e2e/hub-studio-vertical.spec.ts` — file SSOT API vertical (publish→discover→agent) + Studio Ontology/Composer/Simulation MISSING honesty (not full 11-scenario)
- **MISSING:** `/field` page (sheet only)

## Agent

| Path | Status |
|------|--------|
| Formula compose-compare | COMPLETE (file facts) |
| Ontology-aware plan | COMPLETE (no invented causes) |
| Unified product recommend | COMPLETE (no checkout; recommend events tracked) |
| Product/Service inquiry | COMPLETE (file inquiries + status; no checkout) |
| Hub Action runtime | COMPLETE for registered actions |
| Discovery via Postgres | PARTIAL (dual-write + read when service role; files fallback) |
| Composition DAG engine | PARTIAL (P1: validate + compose + execute + evidence; PG dual-write optional) |

## Tests (scripts)

`test:unified-resources`, `test:schema-mapper`, `test:ontology-agent-plan`, `test:data-workspace`, `test:data-pool-layers`, `test:formula-compose`, `test:resource-pools`, `test:action-platform` — file-backed.

## P0 decision

Do **not** delete file catalogs. Dual-write Hub resources to Postgres when `SUPABASE_SERVICE_ROLE_KEY` is set. Reads prefer DB, fall back to files. Original blobs stay on disk.

## P0 delivered in this pass

- `supabase/migrations/081_hub_resources.sql` (hub_resources, versions, relations; optional vector)
- Dual-write: `putUnifiedResource` / `putResource` → Postgres if service role exists
- Discovery: `lib/resource-discovery` + `GET /api/platform/resource-discovery?q=`
- Composition: DAG cycle check only (`lib/resource-composition/dag.ts`) — no fake execution
- Agent shop path uses Discovery scoring; still recommend-only

**Postgres live apply (#8):** attempted 2026-12-14 Asia/Seoul. Project `qbvvtzccmiufxgwehdnx` is **INACTIVE** (restore → 402 unpaid invoices). **User deferred Vercel + Supabase** (unpaid) — do not retry cloud apply/deploy until re-enabled. File SSOT is the only runtime. `npm run db:check-hub-pg` / `db:apply:hub` stay for later.

## P1 delivered

- `lib/resource-composition/` — composeFromDiscovery, validateCompositionPlan (cycle · missing dep · I/O · product/service not invokable), alternatives, executeCompositionPlan, composition evidence
- Main Agent: `searchHubResources` → `composeFromDiscovery` → `executeCompositionPlan` → Evidence (`cev_*` + action `evd_*`)
- `POST /api/platform/resource-composition` (plan or execute)
- Migration `082_hub_composition_evidence.sql` (dual-write when service role; not live-applied here)
- `composeActionPlan` kept for Action Manifest helpers; Agent execution path uses Composition Engine
- Product/service remain recommend/inquire only

## P2 delivered

- Studio ⌘K / Search API: `GET .../projects/:id/search?q=` (file path + content + Resource Pools)
- Quality/Hub panels: `GET .../projects/:id/quality` → Validation, Evidence, Publish Gate, Versions, Dependencies, Deployments (real release/manifest/deployment data; empty states honest)
- Explore → explorer rail; fake Manufacturing Ontology badge removed from nav
- Composer tab → Composition API plan / dry-run (no invented numbers)
- Simulation tab → explicit MISSING (no fake engine)
- Formula preview shows evaluate API response or error
- `test:studio-quality`
