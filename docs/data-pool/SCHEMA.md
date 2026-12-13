# Data Pool schema

Canonical tables (Postgres: `supabase/migrations/078_data_pool.sql`). File-backed MVP mirrors the same shapes under `data/data-pool/`.

| Table | Role |
|---|---|
| `dp_entities` | Company / security / country / product |
| `dp_metrics` | Metric definitions (`period_fixed` \| `point_in_time`) |
| `dp_data_sources` | Filing · provider · creator · API (+ `cites_source_id`) |
| `dp_source_documents` | Raw file pointers + sha256 |
| `dp_raw_ingests` | Immutable raw envelopes |
| `dp_data_observations` | Structured values (not truth) |
| `dp_data_validations` | Independence-aware compare results |
| `dp_canonical_facts` | Issued verified facts only |
| `dp_derived_facts` | Formula + input fact versions |
| `dp_data_history` | Lifecycle events |
| `dp_data_contributions` | Creator contribution ledger |

## Observation / fact temporal fields

`period` · `published_at` · `collected_at` · `effective_at` — see [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Access

`POST /api/platform/data-pool/query` → `queryFacts()` (verified only by default).
