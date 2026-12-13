---
name: screen-designer
description: >-
  Rimvio autonomous product UI — route/button inventory, screen design, Hub tokens,
  implement and browser-verify. Use for new Hub/Creator features, buttons, or UX refactors.
---

# Rimvio Screen Designer (workspace)

**Canonical skill (full prompt + phases):**  
`rimvio-agent-and-hub/.cursor/skills/screen-designer/SKILL.md`

**Design SSOT:**  
`rimvio-agent-and-hub/DESIGN.md` · `DESIGN.md` (workspace index at repo root)

## Quick start

| Step | User says | Agent does |
|------|-----------|------------|
| 1 Discover | "전체 라우트와 버튼 조사, 화면 설계 목록" | Phase A only — inventory table, no code |
| 2 Design | "버튼 목적에 맞게 화면 설계, 코드 수정 금지" | Phase B — per-screen spec |
| 3 Build | "승인된 화면부터 구현" | Phase C + `rimvio-ui` rule |
| 4 Verify | "브라우저 검수" | Phase D |

## Which codebase

- **Hub / rimvio.com:** `rimvio-agent-and-hub/frontend/`
- **Globe / Context root app:** `D:/rimvio/app/`, `components/`

When in doubt, read `DESIGN.md` at workspace root.

Open the **canonical** skill file above for the complete **RIMVIO — Autonomous Product UI Designer** prompt and work report template.
