# Rimvio Product Architecture (locked)

**Brand line:** From Human Knowledge to AI Action.  
**One sentence:** An AI Action Infrastructure that stores, searches, executes, and improves **verified Actions** so AI can perform real tasks — not chat-only answers.

**Source poster:** product vision board (Agent ↔ Studio dual track · Hub marketplace · Action Infrastructure · ecosystem expansion).  
**Agent ↔ Hub ↔ Runtime law:** [`AGENT_HUB_RUNTIME.md`](./AGENT_HUB_RUNTIME.md) — Studio authors; Hub registers; Agent discovers/composes; Runtime executes (never Studio source).  
**Main Agent Core + Hub (code map):** [`MAIN_AGENT_CORE_HUB.md`](./MAIN_AGENT_CORE_HUB.md) — Core discovers Hub resources; no parallel Runtime packages; file SSOT while cloud deferred.  
**E2E MVP scenario:** [`E2E_ACTION_EXECUTION_MVP.md`](./E2E_ACTION_EXECUTION_MVP.md) — fixture Action `commerce.price-compare` end-to-end.  
**Initial OS MVP:** [`SYSTEM_SHUTDOWN_MVP.md`](./SYSTEM_SHUTDOWN_MVP.md) — Hub `system.shutdown` via windows-local Runtime (Dry Run default).  
**Live quote MVP:** [`STOCK_BRIEF_MVP.md`](./STOCK_BRIEF_MVP.md) — Hub `research.stock-brief` via Yahoo delayed quotes (mock ≠ live).  
**Hub extensibility E2E:** [`HUB_EXTENSIBILITY_E2E.md`](./HUB_EXTENSIBILITY_E2E.md) — new Action without Agent Core Action-id hardcoding.  
**Data Pool (shared facts):** [`../data-pool/ARCHITECTURE.md`](../data-pool/ARCHITECTURE.md) — Raw ≠ Canonical; Agent queries verified facts without LLM invent.  
**Resource Pools (Hub):** [`../resource-pools/ARCHITECTURE.md`](../resource-pools/ARCHITECTURE.md) — one Hub, many pool kinds; project stores ID@version refs only.  
**Formula Pool:** [`../resource-pools/FORMULA_POOL.md`](../resource-pools/FORMULA_POOL.md) — deterministic AST formulas over verified Data Pool facts.

```text
RIMVIO PLATFORM
└── AI Action Infrastructure
    ├── Audiences             Individual · Enterprise · Creator · Developer
    ├── Rimvio Agent          사용자 AI — NL 실행 · 다중 Agent · 검증/복구 · 개인화
    ├── Hub Studio            AI 코딩 · IDE · 검증(품질) · Hub 배포·수익화
    ├── Rimvio Hub            Store · Creator Center · Economy · Community · Enterprise
    ├── Action Infrastructure Standard · Runtime · Verification · Recovery · Network · Knowledge
    └── Ecosystem path        Individual → Creator → Enterprise → Global
```

## Shared law

| Layer | Owns | Never |
|---|---|---|
| **Agent** | Goal → plan → discover → run → deliver | Inventing Action truth in chat |
| **Studio** | Author Action packages under Guideline | Publishing without Verification |
| **Hub** | Search · version · reuse of verified Actions | Running unverified packages as succeeded |
| **Runtime** | Permission → execute adapters | Marking success without Verification |
| **Trust** | Checks · evidence · recovery · quality | Trusting model claims alone |
| **Economy** | Usage attribution first | Payout before fee / refund / fraud policy |
| **Knowledge** | Domain packs that Actions may consume | Treating Knowledge as a second Runtime |

Agent and Studio are **dual tracks** that share **Action Standard**, **Registry**, **Runtime**, and **Verification**. One published Action must be reusable by many Agents.

## Runtime loop

```text
User NL → Agent → Plan → Hub Discovery → Composition → Permission?
  → Execution Runtime → Verification → Evidence → Outcome
                         ↓ fail
                      Recovery → Runtime
```

```text
Studio AI Coding → Guideline → Generate/Edit → Test → Verify
  → Release Package → (approved) Hub Publish → Registry
```

## Surface map (current monolith)

Until extract is required, packages live as modules under `lib/action-platform/` and routes under `app/platform/`.

| Product surface | Route | Code |
|---|---|---|
| Agent | `/platform/agent` | `agent.ts` · `discovery.ts` · `composer.ts` · `runtime.ts` |
| Hub | `/platform/hub` | `lib/action-platform/registry.ts` · `usage.ts` |
| Studio | `/platform/studio` | `lib/action-platform/studio.ts` · `guideline.ts` |
| Admin | — | not started |
| Hybrid / Desktop | `/platform/hybrid` · `apps/pc-desktop` | Electron Win+macOS shell · Runtime adapters · OS Actions (`windows-local`; `macos-local` later) — see `HYBRID_PLATFORM.md` |
| Docs | `docs/action-platform/` | this tree |

## Package map (target → today)

Recommended monorepo names map to modules now. Do **not** create empty `apps/` / `packages/` / `services/` trees until a package has a real import boundary and a second deploy unit.

| Target package | Current module | Status |
|---|---|---|
| `action-schema` | `types.ts` · `validate.ts` | shipped |
| `action-sdk` | builtins + Studio `action.json` steps | thin |
| `agent-core` | `agent.ts` | shipped (Hub discovery → compose → Runtime) |
| `planner` | `discovery.ts` · `composer.ts` | shipped (deterministic MVP) |
| `registry` | `registry.ts` | shipped |
| `runtime` | `runtime.ts` · `fixtures.ts` · `xlsx.ts` | fixture only |
| `browser-runtime` / `api-runtime` / `desktop-runtime` | adapters gated, not wired | not started |
| `verification` | checks in `runtime.ts` | shipped |
| `evidence` | evidence JSON under store | shipped |
| `recovery` | retry in `runtime.ts` | thin |
| `permissions` | `authorizeAction` | thin |
| `trust-engine` | success rate via usage | thin |
| `ai-coding-agent` | `runCodingAgent` (declarative, not LLM) | thin |
| `guideline-engine` | `guideline.ts` | shipped |
| `release-manager` | Studio release packages | shipped |
| `creator-economy` | `usage.ts` attribution only | attribution only |
| `ui` | `components/action-platform/*` | shipped |

## Audiences (from vision board)

| Audience | Job | Primary surface |
|---|---|---|
| Individual | 일상·업무 자동화 | Agent |
| Enterprise | 조직 생산성 · 전용 Action | Agent + Enterprise Hub |
| Creator | 기능 제작 · 수익화 | Studio → Hub Creator Center |
| Developer | 전문 확장 · SDK/Runtime | Studio + packages |

## Product feature tree (build checklist)

### A. Agent (poster: 4 pillars)

| Module | MVP now | Next |
|---|---|---|
| Home | Chat console | Recent runs · recommended Actions |
| Natural language execution | Text NL → Action | Voice ingress |
| Multi-Agent collaboration | Single Agent path | Role Agents · handoff |
| Real-time Verification & Recovery | Phase log · retry | Live status strip · alternate Action |
| Personalization & Learning | — | Preference / success memory |
| Task Workspace | Phase log | Browser · file · email step UI |
| My Agents | — | Roles · specialties |
| Tools & Capabilities | Hub discovery | Connection status |
| Files & Outputs | Verified xlsx | PDF · email send Action · multi-artifact |
| Execution History | Store JSON | UI history |
| Subscription & Usage | — | Plans · limits |

### B. Studio (poster: 4 pillars)

**UI SSOT:** [`STUDIO_UI_SPEC.md`](./STUDIO_UI_SPEC.md) — 7 regions, button contracts, status machines, API map.

| Module | MVP now | Next |
|---|---|---|
| Project Dashboard | List · create | Status · versions |
| AI Coding Agent | Tool loop OBSERVE→VERIFY · task store · 4 modes · cancel | LLM planner · live SSE UI · Diff apply |
| Professional IDE | Flat explorer · textarea · dark shell | Tree CRUD · tabs · Run · Console 4-pane |
| Action Verification System | Guideline + runtime checks | Toxicity / quality grade |
| Hub Publishing & Monetization | Approved publish | Deploy gates UI · Creator Center |
| Action Designer | Via `action.json` | `createAction` / SDK tree |
| Runtime & Harness | Fixture execute | Browser / API / Desktop sandbox |
| Test Lab | Test + logs | Case matrix · Problems jump |
| Preview Workspace | — | Output-schema Preview · Docs · Analytics |
| Release Manager | Release package | Changelog · visibility · Hub URL |

### C. Hub (poster: 5 pillars)

| Module | MVP now | Next |
|---|---|---|
| Action Store | List · search · sample badge | Categories · recommend |
| Creator Center | `creatorId` + contribution counts | Portfolio · settlement UI |
| Action Economy | Usage attribution | Revenue share · payout |
| Community | — | Share · rating · collab |
| Enterprise | — | Private catalog · org ACL |
| Action Detail | Manifest · stats · no fake rating | Reviews |
| Action Version | Semver files | Diff UI |
| Composition | Score-ranked pick | Multi-Action graphs |

### D. Action Infrastructure (poster: 6 pillars)

| Pillar | MVP now | Gap / next |
|---|---|---|
| Action Standard | Intent · input · effect · verification | Explicit **Target** field in schema |
| Execution Runtime | Fixture · local xlsx | Browser · API · Desktop |
| Verification Engine | File/schema/rows/price · evidence | Quality grade · toxicity |
| Recovery System | Same-Action retry | Alternate Action / path suggestion |
| Action Network | Single Action pick | Multi-Action workflow graph |
| Data & Knowledge | Fixture tables only | Finance / Business / Expert packs (not a second Runtime) |

### E–F. Economy · Admin

Shipped thin: usage attribution.  
Not started: payout, fraud, admin console, billing plans, org ACL.

## Gaps caught from the vision board (were missing or underspecified)

| Item | Why it matters | Doc / code status |
|---|---|---|
| **Four audiences** (Individual / Enterprise / Creator / Developer) | Surfaces and ACL differ by job | Documented above · Enterprise ACL not built |
| **Brand line** “Human Knowledge → AI Action” | Positioning lock | Documented |
| **Multi-Agent collaboration** | Complex jobs need handoff, not one chat essay | Listed under Agent · not built |
| **Personalization & Learning** | Agent gets better with use | Listed · not built |
| **Voice** (with NL) | Poster: voice/text | Text only for now |
| **Studio Preview pane** (right rail product preview) | Creator sees Action as user sees it | Inspect rail exists · true Action preview thin |
| **Toxicity / quality grade** in Studio verification | Trust beyond schema pass | Not built · do not fake scores |
| **Creator Center** (vs bare creatorId) | Settlement · portfolio | Attribution only |
| **Community** (share / rate / collab) | Hub network effects | Not built · no fake ratings |
| **Enterprise private Hub** | Org catalog · ACL | Not built |
| **Action Standard Target** | Poster lists Intent · Target · Input · Effect · Verification | Add to schema in a later pass |
| **Data & Knowledge** as infrastructure pillar | Domain packs feed Actions | Must not become parallel Runtime |
| **Recovery → alternate path** | Poster: retry + suggest other path | Retry only today |
| **Ecosystem expansion path** | Individual → Creator → Enterprise → Global | Roadmap narrative · not a feature toggle |
| **Email send** in Agent demo flow | Poster UI: report → xlsx → email | No email Action yet · do not claim sent |

## Repo layout decision

```text
Keep (now):  single Next.js app + lib/action-platform + app/platform/*
Later:       extract packages/* when a second deploy unit or public SDK needs it
Never:       parallel Action Runtime next to lib/action-platform for the same loop
```

Legacy Globe / Context / lodging / capability-registry remain on `/` and existing `lib/*`. They are not deleted. New Action Platform product lives under `/platform`.

## Priority (product order)

| Phase | Scope | Goal |
|---|---|---|
| 1 | Agent + Runtime | AI performs a real verified task |
| 2 | Standard + Registry | Searchable Action contracts |
| 3 | Studio + Coding Agent | Anyone can author Actions |
| 4 | Verification + Evidence | Trust before success |
| 5 | Hub + Publishing | Reuse across Agents |
| 6 | Creator Economy | Attribution → later payout |
| 7 | Action Network | Auto composition at scale |

Phases 1–6 have a **vertical slice** in this repo. Phase 7 and live adapters are next build work, not empty folder scaffolding.
