# Rimvio Data Pool (locked)

**One sentence:** Shared data infrastructure that **preserves raw sources**, **cross-checks independent origins**, and serves **verified facts** to Agent / Hub Actions — without LLM inventing numbers.

**Independence:** Action Hub ≠ Data Pool. Actions *consume* Data Access API; they do not own entity facts.  
**Hub surface:** Data Pool is the first kind under [`../resource-pools/ARCHITECTURE.md`](../resource-pools/ARCHITECTURE.md) (Studio Resource Pools sidebar).

```text
Online · Creators · Imports
        ↓
① Raw Data Layer          (immutable originals + hash)
② Standardization Layer   (entity · unit · period · metric)
③ Verification Layer      (independence · conflict · freshness)
④ Canonical Data Pool     (verified facts + versions)
⑤ Data Access API         → Rimvio Agent · Hub Actions
```

## Five spaces

| Space | Role | Contamination rule |
|---|---|---|
| **Raw** | Official filings, API payloads, Creator Excel/CSV — byte-identical | Never mutate |
| **Structured** | Normalized observations (not yet truth) | May be wrong; isolated |
| **Verified / Canonical** | Issued facts after independence-aware verification | Raw/Creator errors must not overwrite |
| **Derived** | Deterministic metrics (PER, margins) + formula + input versions | Recompute from pinned inputs |
| **History** | Ingest · verify · issue · supersede timeline | Point-in-time replay |

## Temporal fields (mandatory)

| Field | Meaning |
|---|---|
| `period` | Economic interval the number describes (e.g. `2026-Q3`) |
| `publishedAt` | When the source published to the market |
| `collectedAt` | When Rimvio collected the payload |
| `effectiveAt` | As-of instant the value is valid (critical for price-like / PER) |

Fixed-period facts (quarterly revenue) and point-in-time facts (PER) **must not** share one ambiguous timestamp model.

## Verification law

- Prefer **source independence** and **lineage to original** over majority vote.
- Copies of the same filing count as **one** independent root.
- Unverified / conflict observations are **never** returned as canonical facts.
- Agent must not treat pending Creator data as verified.

## Agent loop (no LLM numerics)

```text
NL → Intent → Data Discovery → Data Access API (verified only)
  → Deterministic derive → (optional) LLM interpretation
  → Verification of cited fact versions → Response
```

Missing facts → schedule collect Action or accept Creator data as **pending**, not verified.

## Studio

Data tab (Explorer · Import · Sources · Validation · Schema · Derived · History) is a **projection** of Data Pool — not Action-private storage.

## MVP wire (this repo)

| Concern | Path |
|---|---|
| Types · pipeline · access | `lib/data-pool/` |
| File store (dev / CI) | `data/data-pool/` via `DATA_POOL_ROOT` |
| Postgres schema | `supabase/migrations/078_data_pool.sql` |
| HTTP | `/api/platform/data-pool/*` |
| UI shell | `/platform/data` |
| Original vs Canonical | `lib/data-pool/layers.ts` · write-once Raw/blobs · `GET .../datasets/:id/layers` |

### Original ≠ Canonical (enforced)

| Layer | Mutability | Agent |
|---|---|---|
| **Original** (`workspace/blobs`, `raw/*.json`) | **Write-once** (`wx`) + sha256 integrity | Never as truth |
| **Structured** (parsed · observations) | Updatable package meta; observations may be wrong | Not Access API default |
| **Canonical** (issued verified facts) | Versioned issue / supersede | `queryFacts` only |

`canonicalizePackage` stamps `originalSha256` on each Raw ingest payload. Creator uploads stay structured until independence verify — they do **not** auto-fill Canonical.

**Not claimed yet:** live DART/EDGAR ingest at scale, TimescaleDB, Creator payout for data, full Studio Validation Center UX.

## PR reject

- LLM answering revenue/PER without Data Access citation  
- Writing unverified observations into `canonical_facts`  
- Majority vote without independence / lineage  
- Action-private copy of entity facts as second SSOT  
- Mixing `period` and `effectiveAt` for point-in-time metrics  
