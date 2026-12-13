# Multi-LLM + Browser Runtime (locked)

**Code:** `lib/action-platform/llm/` · `lib/action-platform/browser/`  
**UI:** `/platform/studio/settings` · Studio model selector  
**Agent:** `coding-agent/llm-loop.ts` + Playwright tools

## LLM Gateway

```text
Coding Agent → LLM Gateway → Provider Adapter → API → Normalized LLMResponse → Tool Executor
```

| Provider | Env keys | Adapter |
|---|---|---|
| OpenAI | `OPENAI_API_KEY` | `adapters/openai.ts` |
| Anthropic | `ANTHROPIC_API_KEY` | `adapters/anthropic.ts` |
| Gemini | `GEMINI_API_KEY` / `GOOGLE_GEMINI_API_KEY` | `adapters/gemini.ts` |
| xAI Grok | `XAI_API_KEY` / `GROK_API_KEY` | `adapters/xai.ts` |

User keys may also be stored server-side under `ACTION_PLATFORM_ROOT/secrets/` (never returned raw to the client).

## Model selector

- **Auto** — `ModelRouter` picks from registry using task type, complexity, tools/vision needs, speed/budget prefs, connection status.
- **Manual** — GPT / Claude / Gemini / Grok + model list; no silent provider swap.
- Auto-only **fallback** on retryable errors when preference `autoFallback` is on.

## Browser Runtime

Playwright Chromium tools: `browser.launch|open|inspect|get_dom|get_screenshot|get_console_errors|get_network_errors|click|type|fill|submit|reload|navigate|set_viewport|close`.

Screenshots served from `/api/platform/studio/browser/screenshots/:sessionId/:file`.

UI is not marked verified unless browser tools actually ran and passed.

## Agent behavior

1. Resolve model (Auto/Manual).
2. If provider key configured → LLM tool-calling loop.
3. If LLM incomplete → deterministic Guide loop (not a mock LLM).
4. If no keys → deterministic Guide loop; message says LLM was not used.

## APIs

| Path | Role |
|---|---|
| `GET/POST /api/platform/llm/providers` | List · set/clear key · connection test |
| `GET/PUT /api/platform/llm/preferences` | Auto defaults · fallback · speed/budget |
| Studio task POST | `modelMode`, `provider`, `model` |
