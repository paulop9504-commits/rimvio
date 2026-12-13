# End-to-End Action Execution MVP

**Status:** shipped for **fixture** Runtime only. Live API/browser adapters are **not** executed as succeeded without approval.

## Law (unchanged)

```text
Studio authors → Hub Registry stores
Agent discovers & composes Registry manifests only
Runtime executes → Verification → Evidence
Agent never opens Studio `src/actions/**` to run work
```

## MVP Action

There is **no** `product.price_search` id in this repo.

| Field | Value |
|---|---|
| Action ID | `commerce.price-compare` |
| Version | `0.1.0` |
| Intent | `price_compare_xlsx` |
| dataMode | **`fixture`** (sample sellers — not live shopping) |
| Runtime | `fixture` adapter · `network: false` |

Sister builtin: `research.sector-brief` (also fixture).

## Flow

```text
User NL
  → Intent Parser (`parseIntent`)
  → Hub Discovery (`discoverHubActions` → Registry `listActions`)
  → Composition + score gate (`composeActionPlan`)
  → Input Schema gate (`validateActionInput`)
  → Permission (`authorizeAction`)
  → Runtime (`executeAction` / fixture steps)
  → Verification (rules on artifact + output)
  → Evidence (`EvidenceRecord` on disk)
  → Agent outcome (succeeded only if verified)
```

## How to run

```bash
# Unit + E2E suite for Action Platform
npm run test:action-platform

# Product Agent UI
# open http://localhost:3000/platform/agent
# example: "무선이어폰 가격을 판매처별로 비교하고 최저가를 엑셀로 만들어줘."

# API
curl -s -X POST http://localhost:3000/api/platform/agent/run \
  -H "content-type: application/json" \
  -d "{\"utterance\":\"무선이어폰 가격을 판매처별로 비교하고 최저가를 엑셀로 만들어줘.\"}"
```

Store root: `data/action-platform/` (or `ACTION_PLATFORM_ROOT`).

Evidence files: `evidence/evd_*.json`  
Executions: `executions/exe_*.json`  
Artifacts: `artifacts/exe_*.xlsx`

## Fixture vs live

| Mode | Meaning |
|---|---|
| `fixture` | Sample tables from `fixtures.ts`. UI must show sample banner. |
| `live` | Declared on Manifest only when a real adapter is approved. **Not wired for shopping/price APIs in this MVP.** |

Never label a fixture run as live success.

## Registry ports

| Port | Status |
|---|---|
| `fileActionRegistry` | **Implemented** — builtins + local JSON registry |
| `createMemoryActionRegistry` | **Implemented** — in-memory mock for tests |
| DB / remote Hub | **`DB_ACTION_REGISTRY.implemented === false`** |

## Stability in this MVP

| Control | Behavior |
|---|---|
| Input Schema | Reject before / inside Runtime (`input_schema` check) |
| Permission | Deny network / non-fixture without `approvedNetwork` |
| Timeout | Default 30s soft timeout around `runOnce` |
| Retry | `recovery.maxAttempts` (1..3) |
| Idempotency | Optional `idempotencyKey` returns prior execution |
| Outcome | `succeeded` · `partial` · `failed` (verified only on succeeded) |
| Secrets | Redacted from Evidence / persisted input-output |

## Not implemented (do not treat as done)

- Live commerce / market API or browser scrape as product success
- Postgres Hub Registry
- Cross-machine Action Network composition at scale
- Payout / Creator Economy fees
- Agent reading Studio workspace files for execution
