# Initial MVP — Hub-Powered Natural Language PC Shutdown

**Goal:** Prove Rimvio Agent discovers a Hub Action and runs real PC work **only** via Runtime — not by hardcoding OS commands in the Agent.

## Architecture (unchanged law)

```text
NL → Intent → Hub Discovery → Compose → Schema → Permission
  → Runtime (windows-local) → Verification → Evidence → Result
```

| Layer | May | Must not |
|---|---|---|
| Agent | Discover `system.shutdown`, ask confirm, call `executeAction` | `spawn` / `shutdown.exe` / Studio sources |
| Hub Registry | Store Manifest | Run OS commands |
| Runtime | Fixed `shutdown /s /t 60` (or Dry Run) | Accept arbitrary shell strings |

## Action

| Field | Value |
|---|---|
| id | `system.shutdown` |
| version | `1.0.0` |
| adapter | `windows-local` |
| input | `confirmation: boolean` |
| output | `accepted`, `status`, `message` |
| default mode | **Dry Run** (PC not powered off) |

Verification checks **command acceptance**, never claims `machinePoweredOff: true`.

## How to run

### Dry Run (safe — default)

```bash
npm run test:action-platform
```

Or Agent API:

```bash
curl -s -X POST http://localhost:3000/api/platform/agent/run \
  -H "content-type: application/json" \
  -d "{\"utterance\":\"컴퓨터 꺼.\",\"confirmDestructive\":true,\"dryRun\":true}"
```

Without `confirmDestructive`, Agent stops at permission and does **not** call OS shutdown.

### Real Windows shutdown (dangerous)

1. Save all work.
2. Set `RIMVIO_ALLOW_REAL_SHUTDOWN=1`
3. Call with `confirmDestructive: true`, `allowRealShutdown: true`, and `dryRun: false`
4. Runtime runs **only** `C:\Windows\System32\shutdown.exe /s /t 60` (no `/f`)
5. Cancel window: `shutdown /a`

```bash
# PowerShell example — will schedule a real reboot/shutdown delay
$env:RIMVIO_ALLOW_REAL_SHUTDOWN="1"
# then POST allowRealShutdown:true dryRun:false confirmDestructive:true
```

## Register another Action (no Agent Core rewrite)

1. Author Manifest (Studio or JSON) under Action Standard
2. `publishAction(manifest)` / Studio publish → file Registry
3. Ensure intent/description tokens match NL
4. Agent `discoverHubActions` → `executeAction` — no new hardcoded Agent branch required for discovery

`system.shutdown` has a discovery boost for safety phrases; other Actions rely on Manifest text scoring.

## Hub-driven capability

Agent executes only **published** Registry entries (`listExecutableActions` / `getExecutableAction`).

| Hub state | "컴퓨터 꺼" |
|---|---|
| `published` | Discovery → Runtime (Dry Run by default) |
| `disabled` | No Runtime dispatch. Message: 비활성화. Evidence `not_dispatched` |
| `deleted` | No Runtime dispatch. Message: 삭제. Evidence `not_dispatched` |
| published again | Works again without Agent code changes |

`setActionDeployment(id, "published" \| "disabled" \| "deleted")`. Builtin seed stays in code so Hub can republish; it is not an executable catalog while disabled or deleted.

## Not implemented / not claimed

- Immediate force shutdown (`/f`)
- Guaranteed cancel after OS accepted the request
- Proving the machine is already powered off
- Non-Windows real shutdown
- Remote Hub DB Registry
