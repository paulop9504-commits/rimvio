# Rimvio Studio — Experience IA (locked direction)

**Tagline:** Build anything. Verify everything. Reuse everywhere.

**Principle:** Each Studio surface is a **projection** on one Hub Resource Engine — not a separate product.  
**User law:** Never teach “Resource Pool” in L1 copy. Users tap **데이터 올리기 · 분석 만들기 · 시뮬레이션 · 기능 만들기**; pools are L3 storage + wiring.

**Related:** [`STUDIO_UI_SPEC.md`](./STUDIO_UI_SPEC.md) · [`../resource-pools/ARCHITECTURE.md`](../resource-pools/ARCHITECTURE.md) · [`../resource-pools/FORMULA_POOL.md`](../resource-pools/FORMULA_POOL.md)

---

## 1. Three columns (reference: data IDE + AI rail)

```text
┌──────────────┬────────────────────────────────────┬─────────────────┐
│  EXPLORER    │  WORKSPACE (kind-specific)         │  AI STUDIO      │
│  Project     │  Data grid · Schema map · Formula  │  Plan · edits   │
│  Library*    │  Simulation · Action code          │  logs · verify  │
│  Quality     │  Resource Composer (connect)       │  approval gates │
│  Hub         │                                    │                 │
└──────────────┴────────────────────────────────────┴─────────────────┘
* L1 label: 라이브러리 (shared reusable assets) — not “Resource Pools” in UI.
```

| Column | L1 role | L3 |
|---|---|---|
| **Explorer** | 파일과 재사용 자원 탐색 | PROJECT tree · pool catalog refs · Hub publish |
| **Workspace** | 종류별 작업 | Runtime adapters per kind (never one editor for all) |
| **AI Studio** | 작업 지시·자동화 | Coding agent + future compose agent (schema · formula · validate) |

---

## 2. Explorer tree (left) — two kinds

| Branch | Meaning |
|---|---|
| **PROJECT** | 현재 만들고 있는 작업물 (`data/` `schemas/` `formulas/` `simulations/` `actions/` `tests/` `rimvio.project.json`) |
| **라이브러리** | Hub에 등록된 재사용 자원 — attach = `id@version` in `rimvio.resources.json` only |
| **QUALITY** | Validation · Verification · Evidence (Studio + Pool status) |
| **HUB** | Published · Versions · Dependencies |

**Rule:** PER Formula finished in Samsung project → **register to Library (Formula)**, not fork under `src/`.

---

## 3. Workspace kinds (center)

| Workspace | When | Must not |
|---|---|---|
| **Data** | CSV/JSON/API · Data passport | Treat rows as executable code |
| **Schema mapper** | Upload → Rimvio finance (or domain) schema | Silent auto-publish without verify |
| **Digital Ontology** | Entity graph · relations · properties · validate · publish | LLM-invented entities as SSOT |
| **Formula** | Slots · AST/expression · preview on test entity | `eval` · LLM arithmetic |
| **Simulation** | Formula + Data refs · parameters | Skip verification gate |
| **Action** | Verified refs → executable Action | Copy pool payloads into `src/` SSOT |
| **Resource Composer** | Drag/connect Data → Formula → Sim → Action | Bypass schema/version/asOf checks |
| **Code** (default) | `actions/` `tests/` TS/JSON | Default for all resource kinds |

**Phase 1 ship (now):** **Data Workspace** (`DataWorkspaceStudio` + `lib/data-pool/workspace/`) · Schema mapper (next) · Formula workspace · AI Studio agent · Validator/Evidence hooks.

Data flow (locked):

```text
Studio UI → Data Workspace → Ingestion (packages) → Raw blob → Parse → Map → Validate
 → Canonicalize (approve) → Data Pool observations → Publish (approve) → Hub resource
```

Lifecycle UI: Uploaded → Parsed → Mapped → Validated → Canonical → Published (separate Canonicalize / Publish actions).

**Phase 2:** Simulation · Knowledge studio · full Composer UI.

---

## 4. AI Studio Agent (right)

Not Q&A — **executes a plan** with human gates:

```text
inspect upload → schema · gaps → sources → standard schema
→ create PER/ROE formula → test run → verify → propose Library publish
```

Surfaces in UI: plan steps · touched files · run log · errors · verification · **approve** before mutating canonical data or public publish.

Wires to: `lib/action-platform/coding-agent/` today; future `formula-pool/compose-*` and Data Pool ingest for financial vertical.

---

## 5. Common resource model (L3)

Product `Resource` interfaces map to **`ResourcePassport`** + pool-specific stores:

| Concept | SSOT |
|---|---|
| `resourceId` + `version` | `id` + `version` + `pool` |
| `inputSchema` / `outputSchema` | passport fields |
| `validationStatus` / `verificationStatus` | Data Pool validation + Pool `verificationStatus` |
| `dependencies` | `rimvio.resources.json` + `related[]` |
| `visibility` | Hub publish policy (future) |

**Runtime adapters (separate):** Data access API · Formula evaluate · Action Runtime · Simulation engine — never one executor.

---

## 6. Code map (this repo)

| Experience | Path |
|---|---|
| Studio shell | `components/action-platform/studio/StudioIde.tsx` |
| Explorer | `explorer/FileExplorer.tsx` · `ResourcePoolsPanel.tsx` |
| Workspace router | `workspace/WorkspaceSurface.tsx` |
| AI | `assistant/StudioAssistant.tsx` |
| Resource engine | `lib/resource-pools/` · `lib/data-pool/` · `lib/formula-pool/` |
| Compose (Agent product) | `lib/formula-pool/compose-compare.ts` |

---

## PR reject

- Single Monaco editor as the only workspace for Data/Formula  
- L1 copy “Resource Pool” / “Geo Social” style infra nouns  
- AI mutating canonical facts or Hub publish without approval  
- Executing Data like Action bytecode