# Action Platform roadmap

Canonical product tree: [`PRODUCT_ARCHITECTURE.md`](./PRODUCT_ARCHITECTURE.md).

## Shipped (vertical slice of phases 1–6)

| Phase | What works |
|---|---|
| 1 Agent + Runtime | `/platform/agent` discovers Hub Actions, runs fixture adapters, downloads verified xlsx |
| 2 Standard + Registry | `validateActionManifest` · builtins · published Studio Actions |
| 3 Studio + Coding Agent | coding-agent + Multi-LLM gateway + Playwright browser tools · Auto/Manual model selector · settings |
| 4 Verification + Evidence | file / schema / rows / lowest_price · sha256 · one recovery retry |
| 5 Hub + Publishing | `/platform/hub` list/detail · approved publish only |
| 6 Economy (base) | Usage attribution + creator contribution counts · **no payout** |

Fixture / sample data is labeled in UI, manifests, and Excel source columns. Live Coupang / market APIs are not connected.

## Next (ordered)

1. **Hybrid Phase 2** — Desktop Local Terminal/Build IPC + workspace FS permissions ([`HYBRID_PLATFORM.md`](./HYBRID_PLATFORM.md)).
2. **Studio IDE shell** — grow `/platform/studio` toward [`STUDIO_UI_SPEC.md`](./STUDIO_UI_SPEC.md) 7 regions.
3. **Agent Home** — recent runs, recommended Actions, execution history UI.
4. **Composition** — multi-Action plans with one shared Verification pass.
5. **SSE-first Studio UX** — stream token + tool events while LLM runs.
6. **One live `api` adapter** — behind permission approval; keep fixture path.
7. **Hybrid Phase 3** — Cloud↔Local Hub sync + conflict UI.
8. **Postgres** — apply `077_action_platform.sql` with per-user RLS when leaving the file store.
9. **Creator Economy** — payout only after fee, refund, and fraud rules.
10. **Action Network** — automatic cross-Action composition at scale.
11. **Monorepo extract** — only when a package needs a second deploy unit or a public SDK.

## Out of this product slice

Globe, lodging search, and the existing capability graph stay on their current paths. Do not merge them into Action Platform Runtime.
