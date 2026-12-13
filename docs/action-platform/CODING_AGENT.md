# Studio Coding Agent (locked)

**Code:** `lib/action-platform/coding-agent/`  
**UI:** `/platform/studio/[projectId]` · modes + task inspect  
**Spec:** [`STUDIO_UI_SPEC.md`](./STUDIO_UI_SPEC.md)

## Loop

```text
OBSERVE → PLAN → ACT → EXECUTE → OBSERVE RESULT → ANALYZE → REPAIR → VERIFY → COMPLETE
```

All file / test / verify work goes through **ToolExecutor** (`tools.ts`). LLM does not touch the host FS directly.

## Shipped now

| Piece | Behavior |
|---|---|
| Task persistence | File store under `ACTION_PLATFORM_ROOT/agent-tasks` |
| Orchestrator | Deterministic Guide-mode planner + tool loop |
| Tools | inspect/search/read/create/patch, build/typecheck/test/guideline/verify/release, sandbox markers, plan update, ask_user |
| Repair | Guideline/verify failures → patch fixtureReason/description · max 30 iterations · max 3 same-error streak |
| Checkpoint | Snapshot before ACT · restore API |
| SSE | `GET .../tasks/:id/events` |
| Controls | pause · resume · cancel · restore_checkpoint |
| Studio UI | Mode pills · start task · cancel · plan/stage log |

## LLM + Browser

See [`MULTI_LLM_BROWSER.md`](./MULTI_LLM_BROWSER.md). Real OpenAI/Anthropic/Gemini/xAI adapters + Playwright tools are wired. Without API keys the agent uses the deterministic Guide loop and says so — it does not fake an LLM.

## Honest gaps

| Piece | Status |
|---|---|
| Host `tsc` / eslint on generated trees | Manifest schema check only |
| Git diff/rollback | `shipped: false` |
| True mid-flight pause UX | Cancel/pause flags checked between stages; long tool calls are atomic |
| Postgres task store | File store (same as Action Platform MVP) |
| Live SSE while LLM streams tokens | Task event SSE exists; token stream is polled via task events |

## API

| Method | Path |
|---|---|
| POST/GET | `/api/platform/studio/projects/:id/agent/tasks` |
| GET | `/api/platform/studio/projects/:id/agent/tasks/:taskId` |
| GET (SSE) | `/api/platform/studio/projects/:id/agent/tasks/:taskId/events` |
| POST | `/api/platform/studio/projects/:id/agent/tasks/:taskId/control` `{ action }` |
| POST | `/api/platform/studio/projects/:id/agent` | legacy wrapper → orchestrator |

## Success law

`completed` + `guideline.passed` + `verification.verified` only when Runtime checks pass. Fixture/sample data stays labeled. Hub publish still needs explicit approval.
