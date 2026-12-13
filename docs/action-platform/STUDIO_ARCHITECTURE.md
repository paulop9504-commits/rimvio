# Rimvio Hub Studio — Architecture (locked)

**This repo is the Next.js monolith `d:\rimvio`.**  
The `frontend/backend/shared/infra` tree in product briefs maps as follows — do **not** invent a parallel `rimvio-agent-and-hub/` app.

## Path map (target → actual)

| Brief path | Rimvio path |
|---|---|
| `frontend/app/studio/**` | `app/platform/studio/**` + `components/action-platform/studio/**` |
| `backend/src/studio-agent/**` | `lib/action-platform/coding-agent/**` |
| `backend/src/studio-tools/**` | `lib/action-platform/coding-agent/tools.ts` (+ future `tools/` split) |
| `backend/src/llm/**` | `lib/action-platform/llm/**` |
| `backend/src/studio-runtime` / browser | `lib/action-platform/browser/**` + hybrid desktop |
| `shared/studio/**` | `lib/action-platform/coding-agent/types.ts` + `components/.../types` |
| `shared/action-standard` | `lib/action-platform/types.ts` · `validate.ts` · `ACTION_STANDARD.md` |
| `infra/migrations/studio_*.sql` | `supabase/migrations/` when leaving file store (`077_action_platform.sql` base) |
| `docs/STUDIO_*.md` | `docs/action-platform/STUDIO_*.md` |

## Principle

```text
Shared UI components  →  Shared domain (action-platform)  →  Environment adapters
```

- Agent never invents verify/deploy success.
- No empty scaffold dump of 100+ files — fill modules when behavior exists.
- Phase order: files+editor → LLM agent → terminal/build → index/preview → Action Standard polish → sandbox/release.

## Frontend module tree (Phase 1+)

```text
components/action-platform/studio/
  StudioShell.tsx          # layout chrome
  StudioTopBar.tsx
  StudioIde.tsx            # project workspace root (was studio-ide.tsx)
  explorer/
    FileExplorer.tsx
    FileTree.tsx
  editor/
    CodeEditor.tsx         # Monaco
    EditorTabs.tsx
  assistant/
    StudioAssistant.tsx
  terminal/
    TerminalPanel.tsx
  preview/
    LivePreview.tsx
  deploy/
    ReleasePanel.tsx
  hooks/
    useStudioProject.ts
    useStudioAgent.ts
  types/
    studio-ui.ts
```

## Backend modules (already / extend in place)

```text
lib/action-platform/
  coding-agent/   # orchestrator · tools · llm-loop · task-store
  llm/            # gateway · providers · router
  browser/        # Playwright
  hybrid/         # web/desktop adapters
  studio.ts       # projects · files · publish
```

## Implementation phases

| Phase | Ship |
|---|---|
| **1** | Modular shell · real file tree · Monaco · save/load API |
| **2** | LLM agent loop (exists) · assistant UI modules |
| **3** | Terminal/build panels wired to real tools |
| **4** | Indexer · richer preview |
| **5** | Guideline/validation panels |
| **6** | Sandbox hardening · release signing |

## Related

- [`RIMVIO_STUDIO_EXPERIENCE.md`](./RIMVIO_STUDIO_EXPERIENCE.md) — Explorer · Workspace kinds · AI right rail
- [`STUDIO_UI_SPEC.md`](./STUDIO_UI_SPEC.md)
- [`CODING_AGENT.md`](./CODING_AGENT.md)
- [`MULTI_LLM_BROWSER.md`](./MULTI_LLM_BROWSER.md)
- [`HYBRID_PLATFORM.md`](./HYBRID_PLATFORM.md)
