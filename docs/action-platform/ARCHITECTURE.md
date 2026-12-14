# Action Platform

**Product tree SSOT:** [`PRODUCT_ARCHITECTURE.md`](./PRODUCT_ARCHITECTURE.md) — Agent · Hub · Studio · Runtime · Trust · Creator Economy.  
**Execution law:** [`AGENT_HUB_RUNTIME.md`](./AGENT_HUB_RUNTIME.md) — Hub Discovery → Compose → Runtime (Agent never runs Studio source).

Rimvio Agent, Hub, and Studio live in this Next.js app. Globe, Context, and the existing capability registry stay where they are.

## Decision

The repo is already one Next.js 16 app with Supabase auth, guest-first access, and a large `lib/` surface. The new product is a module inside that app, not a second runtime and not a microservice split.

| Keep | Add |
|---|---|
| `app/` Globe and existing APIs | `app/platform/*`, `app/api/platform/*` |
| `lib/capability-registry` for the current product graph | `lib/action-platform` for Hub Actions |
| Supabase auth, guest shell | File store at `data/action-platform` (gitignored) |
| `hub-bridge` proxy to the separate Hub origin | Local Hub registry the Agent can execute |

`supabase/migrations/077_action_platform.sql` / `079`–`083` are the Postgres shape. They may be unapplied locally. The running product reads and writes the file store. Row level security is deny-by-default; `083_hub_platform_rls_harden.sql` revokes anon access, service-role-only evidence/executions, and authenticated DML on hub tables. File Discovery mirrors published public|unlisted visibility.

## Loop

```text
Goal → Intent → Discovery → Composition → Permission
  → Runtime → Verification → Evidence → Outcome → Recovery
```

A run is `succeeded` only when every verification check passes. Fixture data is labeled `dataMode: "fixture"` in the manifest, the Agent reply, and the xlsx source column.

## Routes

| Surface | Path |
|---|---|
| Agent | `/platform/agent` |
| Hub | `/platform/hub` |
| Studio | `/platform/studio` |

## Done in this slice

- Action schema validation and guideline checks
- Registry of builtin actions plus Studio publishes
- Fixture runtime, xlsx file, verification, evidence, one retry
- Agent discovery and execution
- Studio project files, coding agent, test, release package, approved publish
- Usage counts per creator. Payout math is not implemented

## Not done

- LLM coding agent. Studio compiles a declarative action from the request
- Live market data, Coupang, or any browser/API adapter
- Open terminal, Git, or `eval` of `handler.ts`
- Organizations, subscriptions, payouts
- Postgres persistence

`handler.ts` is source for the editor. The runtime executes `action.json` steps only.
