# Formula Pool (locked)

**One sentence:** Versioned, deterministic formulas that bind **verified Data Pool facts** → **Derived facts**. No LLM arithmetic.

**Parent:** [`ARCHITECTURE.md`](./ARCHITECTURE.md) · Data facts: [`../data-pool/ARCHITECTURE.md`](../data-pool/ARCHITECTURE.md)

```text
Action / Agent
  → Formula Pool ref (finance.operating-margin@1.0.0)
  → resolve slots → Canonical facts only
  → evaluate AST (whitelist ops)
  → DerivedFact + input fact versions
```

## Laws

| Do | Never |
|---|---|
| Pin formula `id@version` from Hub | Copy formula source into Action `src/` as SSOT |
| Read **verified** canonical inputs only | Use unverified observations |
| Record input fact ids + versions | Silent recompute without lineage |
| Point-in-time slots need `effectiveAt` / `asOf` | Treat PER like quarterly revenue timestamps |

## Expression model

Human string (`operating_income / revenue`) is documentation.  
Execution uses a **whitelist AST** (`div` · `mul` · `add` · `sub` · `ref` · `const`) — no `eval`, no JS in formulas.

## Builtin MVP

| Formula id | Output metric | Inputs |
|---|---|---|
| `finance.operating-margin` | `operating_margin` | revenue, operating_income |
| `finance.per` | `per` | price (point), eps (period) |
| `finance.roe` | `roe` | net_income, equity |
| `finance.debt-ratio` | `debt_ratio` | total_liabilities, total_assets |

## v1.0 Resource compose (multi-entity compare)

NL that asks for **비교 + 엑셀** with finance metrics triggers deterministic compose — no per-company Action IDs.

```text
utterance → resolve Data Pool entities + discover formula ids
  → evaluate per entity × metric (verified inputs only)
  → verify (re-eval + AST checksum) → FormulaEvidence records
  → buildXlsx comparison + evidence rows
  → artifact GET /api/platform/formula-compose/{composeId}/artifact
```

| Concern | Path |
|---|---|
| Intent · compose | `lib/formula-pool/intent.ts` · `compose-compare.ts` |
| Evidence store | `data/.../formula-pool/evidence/*.json` (under `ACTION_PLATFORM_ROOT`) |
| Product Agent | `tryFormulaComposeCompare` before Hub discovery |
| Demo seed | `seedFinancialCompareDemo()` — Samsung + SK hynix Q3 2026 |

## Wire

| Concern | Path |
|---|---|
| Definitions · evaluate | `lib/formula-pool/` |
| Hub passport | Resource Pool `formula` (active catalog) |
| HTTP | `POST /api/platform/formula-pool/evaluate` |
| Compose artifact | `GET /api/platform/formula-compose/[composeId]/artifact` |
| Studio | Resource Pools → Formulas · project `rimvio.resources.json` ref |

## PR reject

- `eval` / arbitrary code in formula packages  
- Writing derived results into Canonical without going through Derived layer  
- Formula that invents missing inputs  
