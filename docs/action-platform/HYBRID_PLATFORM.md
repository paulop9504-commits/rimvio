# Rimvio Hybrid Platform (locked)

**One product:** SaaS web + Windows desktop + Local-First — shared UI/domain, environment-specific Runtime.

```text
Shared UI (Next.js /platform/*)
  + Shared Domain (action-platform · coding-agent · llm · browser)
  + Runtime Adapter (web | desktop | cloud | local)
  → Cloud Hub  ↔  Local Hub (same Action Package format)
```

## Environments

| Env | Entry | Local FS / Terminal | Hub |
|---|---|---|---|
| **SaaS** | Browser → rimvio.com / localhost:3000 | No (upload only) | Cloud |
| **Desktop** | `apps/pc-desktop` Electron | Yes (IPC + Local Agent) | Cloud + Local |
| **Local-First** | Desktop offline | Yes | Local only; cloud ops disabled in UI |

## Existing pieces (reuse — do not discard)

| Piece | Path | Role |
|---|---|---|
| SaaS App Router | `app/` · `components/action-platform/` | Shared UI |
| Action Platform | `lib/action-platform/` | Standard · Agent · Hub · Studio |
| Multi-LLM | `lib/action-platform/llm/` | Shared gateway |
| Playwright browser tools | `lib/action-platform/browser/` | Shared browser runtime API |
| Electron shell | `apps/pc-desktop/` | Windows window · tray · NSIS · auto-update |
| Local Agent | `apps/local-agent/` | Paired PC runtime (port 38472) |
| Hybrid adapters | `lib/action-platform/hybrid/` | Capability matrix · env detect |

## Runtime Adapter law

Agent/Tools never assume browser-only or desktop-only APIs. They ask `RuntimeAdapter.can(capability)`. Unsupported work returns a clear redirect (e.g. “Open Rimvio Desktop”).

## Security (Desktop)

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true` on BrowserWindow
- Renderer talks only via `preload` → IPC
- Dangerous FS/terminal ops require approval (Phase 2+)
- Secrets: SaaS server store · Desktop OS/keytar path (Phase 2)

## Local Hub ↔ `invoke_registered`

Same Release Package shape as Cloud Hub (`action.json` + allowlisted `handler.json`).

```text
publishLocalHubReleasePackage
  → data/action-platform/local-hub/{actionId}/
  → registerActionHandler (interpreter allowlist)
  → Discovery merge when desktop | local_first | ACTION_PLATFORM_INCLUDE_LOCAL_HUB=1
  → Agent → Runtime executeAction (invoke_registered)
```

| Env | Local Hub in Discovery |
|---|---|
| SaaS / web | No (`shouldIncludeLocalHub() === false`) |
| Desktop / local-first | Yes |
| Tests | `ACTION_PLATFORM_INCLUDE_LOCAL_HUB=1` |

Not claimed: arbitrary Desktop shell eval, Cloud↔Local sync UI (Phase 3), or Agent Core Action-id hardcoding.

## Phase status

| Phase | Status |
|---|---|
| **1** Electron + Shared UI Studio window + adapters + installer shortcuts | **done (MVP)** |
| **1b** Local Hub Release Package → Runtime `invoke_registered` | **done (this drop)** |
| **2** Local FS/Terminal/Agent workspace IPC | next |
| **3** Cloud↔Local Hub sync · publish/download | next |
| **4** Full desktop coding loop parity | LLM/browser already in SaaS module |
| **5** Hardened installer · offline UX · production update channel | partial (electron-updater already) |

## Run

```bash
# SaaS
npm run dev

# Desktop companion (existing PC shell) — requires electron install in apps/pc-desktop
npm run desktop:dev

# Desktop → Hub Studio (loads local Next or cloud URL)
npm run desktop:studio
```

Env:

- `RIMVIO_DESKTOP_MODE=studio|companion` (default companion)
- `RIMVIO_DESKTOP_URL` — Studio URL (default `http://127.0.0.1:3000/platform/studio`)
- `RIMVIO_API_BASE_URL` — cloud API for local-agent pairing
