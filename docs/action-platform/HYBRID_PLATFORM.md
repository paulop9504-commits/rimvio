# Rimvio Hybrid Platform (locked)

**Three shippable products, one Agent Core (ADR-045):**

| Product | Entry | OS local Actions |
|---|---|---|
| **Web SaaS** | Browser → rimvio.com / localhost:3000 | No |
| **Rimvio Desktop for Windows** | `apps/pc-desktop` Electron · NSIS | `windows-local` (+ file/code) |
| **Rimvio Desktop for macOS** | same Electron app · DMG/ZIP | `macos-local` (**not shipped** — Phase 2+) |

Local-First = Desktop offline mode (Cloud Hub paused; Local Hub only).

```text
Shared UI (Next.js /platform/*)
  + Shared Domain (action-platform · coding-agent · llm · browser)
  + Main Agent Core — runProductAgent / enterRimvioAgentRuntime (ADR-045)
  + Runtime Adapter (web | desktop | cloud | local)  ← capability matrix
  + OS Action Runtime (windows-local | macos-local | file | code | …)
  → Cloud Hub  ↔  Local Hub (same Action Package format)
```

**Do not** create a second Agent Runtime, Tauri fork, or OS-specific Core.  
**Do not** claim macOS UI Automation / Paint / Excel until `macos-local` Hub packages ship and run on a Mac.

## Environments

| Env | Entry | Local FS / Terminal | Hub |
|---|---|---|---|
| **SaaS** | Browser | No (upload only) | Cloud |
| **Desktop** | `apps/pc-desktop` Electron (Win + macOS shell) | Yes (IPC + Local Agent; terminal IPC Phase 2) | Cloud + Local |
| **Local-First** | Desktop offline | Yes | Local only; cloud ops disabled in UI |

## Responsibility split

| Layer | Owns | Must not |
|---|---|---|
| **Main Agent Core** | Intent · Discovery · Composition · Permission · Verify · Evidence · Hub SDK · LLM | Import Win32/macOS APIs · invent Action ids |
| **Hybrid RuntimeAdapter** | `can(capability)` matrix per env | Execute OS UI Automation |
| **OS Action Runtime** | `windows-local` · `macos-local` · spawn/UI/file gates | Own a parallel agent loop |
| **Electron shell** | Window · tray · installer · IPC bridge · Local Agent spawn | Reimplement Discovery/Compose |
| **Hub packages** | Desktop Interact Actions (`desktop.*`) | Hardcode into Core |

### Desktop Companion vs Local Agent (P0-1)

| Path | Entry | Responsibility |
|---|---|---|
| **Product Agent** | `pc-run` → `POST /api/platform/agent/run` (`runProductAgent`) | Hub Discovery · Composition · Runtime · Evidence |
| **Local Agent** | `:38472/run` (pairing / browser purchase) | Cloud-paired shopping · system browser — **not** Hub Agent |

`RIMVIO_PC_RUN_MODE=hybrid` (default): Hub/Product Agent first; paired-browser keywords fall back to local-agent.  
`agent` = Product Agent only · `local` = local-agent only. Requires SaaS `npm run dev` for Product Agent HTTP.

## Existing pieces (reuse — do not discard)

| Piece | Path | Role |
|---|---|---|
| SaaS App Router | `app/` · `components/action-platform/` | Shared UI |
| Action Platform | `lib/action-platform/` | Standard · Agent · Hub · Studio |
| Multi-LLM | `lib/action-platform/llm/` | Shared gateway |
| Playwright browser tools | `lib/action-platform/browser/` | Shared browser runtime API |
| Electron shell | `apps/pc-desktop/` | Win + macOS window · tray · NSIS / DMG · auto-update |
| Local Agent | `apps/local-agent/` | Paired PC runtime (port 38472) |
| Hybrid adapters | `lib/action-platform/hybrid/` | Capability matrix · env detect |
| Windows OS Actions | `windows-shutdown.ts` · `windows-paint.ts` | Windows-only — not macOS |

## Runtime Adapter law

Agent/Tools never assume browser-only or desktop-only APIs. They ask `RuntimeAdapter.can(capability)`. Unsupported work returns a clear redirect (e.g. “Open Rimvio Desktop”).

OS Action adapters (`windows-local` / `macos-local`) are **Executor capabilities**, not new Agent Runtimes (ADR-045).

## Security (Desktop)

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true` on BrowserWindow
- Renderer talks only via `preload` → IPC
- Dangerous FS/terminal ops require approval (Phase 2+)
- Secrets: SaaS server store · Desktop OS/keytar path (Phase 2)
- macOS: Hardened Runtime entitlements stub present; **code signing / notarization not verified** until Apple build host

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

## Cross-platform phase status

| Phase | Deliverable | Status |
|---|---|---|
| **0** | Three-product architecture · Core vs OS Adapter law | **done** (this doc) |
| **1** | Electron macOS DMG/ZIP targets · Apple Silicon + Intel arch · smoke harness | **config done** — macOS artifact + live smoke require a Mac |
| **2** | `macos-local` adapter · Manifest `platforms` filter · FS/Terminal IPC | **done (code)** — live darwin ops pending Mac host |
| **3** | macOS Accessibility Hub packages · TCC UX | later |
| **4** | Signing · notarization · Win Authenticode · update channel | later |

### Hybrid product phases (unchanged backlog)

| Phase | Status |
|---|---|
| **1** Electron + Shared UI Studio + adapters + Win installer shortcuts | **done (MVP)** |
| **1b** Local Hub Release Package → Runtime `invoke_registered` | **done** |
| **2** Local FS/Terminal/Agent workspace IPC | next |
| **3** Cloud↔Local Hub sync · publish/download | next |
| **4** Full desktop coding loop parity | LLM/browser already in SaaS module |
| **5** Hardened installer · offline UX · production update channel | partial (electron-updater already) |

## Desktop packaging

| OS | Command | Artifact | Verified on |
|---|---|---|---|
| Windows 10/11 | `npm run desktop:dist` / `desktop:dist:win` | `Rimvio-Setup.exe` (NSIS) | Windows build host |
| macOS Apple Silicon | `npm run desktop:dist:mac` | `Rimvio-*-arm64.dmg` (+ zip) | **pending Mac** |
| macOS Intel | same | `Rimvio-*-x64.dmg` (+ zip) | **pending Mac** (Electron 35 supports both; live smoke TBD) |

Tauri is **out of scope** — keep Electron.

## Run

```bash
# SaaS
npm run dev

# Desktop companion — requires electron install in apps/pc-desktop
npm run desktop:dev

# Desktop → Hub Studio (loads local Next or cloud URL)
npm run desktop:studio

# Installers
npm run desktop:dist:win   # NSIS (Windows host)
npm run desktop:dist:mac   # DMG+ZIP (macOS host)

# Phase 1 config / optional darwin smoke
npm run test:desktop-macos-phase1
```

Env:

- `RIMVIO_DESKTOP_MODE=studio|companion` (default companion)
- `RIMVIO_DESKTOP_URL` — Studio URL (default `http://127.0.0.1:3000/platform/studio`)
- `RIMVIO_API_BASE_URL` — cloud API for local-agent pairing
- `RIMVIO_DESKTOP_SMOKE=1` — on darwin, launch Electron briefly in Phase 1 smoke
