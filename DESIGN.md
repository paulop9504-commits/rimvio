# Rimvio Design — Workspace index

This workspace contains **two UI codebases**. Use the correct SSOT for each task.

## Hub (rimvio.com team frontend)

**Git:** `rimvio-agent-and-hub/` · **Branch:** `feature/frontend`

| Resource | Path |
|----------|------|
| **Product UI philosophy + workflow** | `rimvio-agent-and-hub/DESIGN.md` |
| Design tokens & Design Hub | `rimvio-agent-and-hub/frontend/lib/design/` |
| Cursor UI rule | `rimvio-agent-and-hub/.cursor/rules/rimvio-ui.mdc` |
| Screen designer skill | `rimvio-agent-and-hub/.cursor/skills/screen-designer/SKILL.md` |

Default workflow: **기능 정의 → 화면 설계 → 구현 → 브라우저 검증**

## Consumer app (legacy root)

**Paths:** `app/`, `components/`, `lib/` at repo root · **Dev:** `localhost:3000`

| Resource | Path |
|----------|------|
| Apple mobile UI | `.cursor/rules/apple-mobile-ui-prompt.mdc` |
| Story / L1 copy | `lib/copy/human-ko.ts` · `.cursor/rules/rimvio-story-layer.mdc` |
| Surface IA | `lib/surface-registry/rimvio-surface-ia.ts` |

Do not apply Hub-only tokens to Globe/Context surfaces without an explicit product decision.

## Shared product docs (Hub repo)

- `rimvio-agent-and-hub/docs/RIMVIO_KNOWLEDGE_ARCHITECTURE.md`
- `rimvio-agent-and-hub/docs/LIVE_BROWSER_WORKSPACE_UI.md`

## Cursor usage

> "Creator에 새 기능을 추가해."

Agent should: read **`screen-designer` skill** → analyze intent → design surface → apply **`rimvio-ui` rule** → implement → verify.

For full-repo UI audits:

> "전체 라우트와 버튼을 조사하고 화면 설계 목록을 만들어." (Phase A only)
