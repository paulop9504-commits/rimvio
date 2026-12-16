# Infra Execution Plane (Phase A)

**Canonical proposal (Project Library):** ask coordinator for `docs/rimvio-infra-architecture-upgrade-proposal.md` in the Project store.  
**Wire:** `lib/rimvio-core/execution-plane.ts` · test: `npm run test:infra-execution-plane`

## Law

1. **Vercel** stays web deploy + short request handling.  
2. **Supabase** stays durable users / projects / Actions / run history / Evidence (+ future Job rows).  
3. **One Agent Runtime** (ADR-045) — Workers execute spine stages; never a second Runtime.  
4. **No Redis/BullMQ** until `evaluateQueueTechIntroduction` gates all pass (measured bottlenecks).  
5. Long/heavy work (`studio_terminal`, coding loops, Playwright, composition workflows) classifies as `agent_job_worker`.  
6. **Phase B (Studio):** `lib/action-platform/coding-agent/async-job/*` — enqueue + CAS claim/heartbeat/fence; `POST .../agent/tasks` returns immediately (`maxDuration=30`). Migration `084_studio_agent_jobs.sql`. Test: `npm run test:studio-async-jobs`.  
7. **Phase 9–13 (Studio Agent intelligence):** Tool Calling + Reasoning Loop (`coding-agent/tool-spec`, `reasoning-loop`, `harness`) → Self-Correction (`self-correction`) → Knowledge Learning (`knowledge-learning/*`) → Trust Governance (`action-trust/*`) → Dynamic Composition (`action-composition/*`). Tests: `npm run test:studio-phase9-13`. No second Agent Runtime; no Redis.

## Planes

| Plane | Owns |
|-------|------|
| `web_request` | Auth, SSR, enqueue, status poll, soft patches, Commit approval |
| `agent_job_worker` | Long execute, terminal/sandbox spawn, multi-iteration loops |

## Adapters (swap later)

`local_process` (live) · `vercel_sandbox` · `cloudflare` · `aws` · `desktop_local` — interface only until Phase C.

## Related

- ADR-045 · ADR-062 · `docs/action-platform/HYBRID_PLATFORM.md` · `docs/SANDBOX_ARCHITECTURE.md`
