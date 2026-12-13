# Studio Agent Loop

Canonical implementation: `lib/action-platform/coding-agent/orchestrator.ts` + `llm-loop.ts`.

```text
OBSERVE → PLAN → ACT → EXECUTE → OBSERVE RESULT → ANALYZE → REPAIR → VERIFY → COMPLETE
```

Limits: maxIterations (default 30) · maxSameErrorRepairs (3) · cancel/pause via task control API.

Tools: `lib/action-platform/coding-agent/tools.ts` (Tool Registry + Executor).  
LLM: `lib/action-platform/llm/` gateway. Browser: Playwright tools when launched.
