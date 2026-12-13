# Studio Implementation Roadmap

Mapped onto `d:\rimvio` (not a separate rimvio-agent-and-hub clone). See [`STUDIO_ARCHITECTURE.md`](./STUDIO_ARCHITECTURE.md).

## Phase 1 — Files + Editor ✅ (this drop)

- Modular UI under `components/action-platform/studio/`
- Real recursive file tree + save API
- Monaco Code Editor
- Existing agent/test/publish still wired

## Phase 2 — LLM Agent UI modules

- Split assistant cards further (plan / tool cards / approval)
- SSE event stream in Assistant while task runs

## Phase 3 — Terminal / Build / Test depth

- Allowlisted terminal panel commands via tools
- Problems jump-to-line

## Phase 4 — Index + Preview

- Symbol/search index
- Browser screenshot preview when session exists

## Phase 5 — Validation panels

- Guideline checklist UI bound to real guidelineIssues
- Security audit panel (honest empty until rules ship)

## Phase 6 — Sandbox + Release

- Hardened sandbox policy
- Release signing / integrity hash

## Rule

Do not create empty NestJS `backend/src/studio-*` trees. Extend `lib/action-platform/**` and App Router APIs.
