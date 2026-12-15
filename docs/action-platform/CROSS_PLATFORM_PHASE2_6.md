# Phase 2.6 — Software Acquisition Infrastructure

**Date:** 2026-12-15 (Asia/Seoul)

Extends the Phase 2.4 Hub Action `software.discover-install`. Same path: Desktop IPC → `runProductAgent` → Discovery → this Action. No new Agent Runtime.

## What was already there (2.4)

Curated catalog, local Software Registry (separate from Hub Actions), HTTPS allowlist, size/timeout download, SHA-256 when required, winget argv allowlist, re-probe after install, user approval, `userTaskCompleted: false`.

## What 2.6 adds

| Piece | Behavior |
|---|---|
| Verification | Publisher name, official HTTPS, allowlisted host, Windows, architecture, license, well-formed winget id. `signatureVerified` stays false until an Authenticode check returns signed. |
| Providers | `curated_catalog` and `local_software_registry`. `searchWebSoftware()` returns no candidates (`web_search_provider_not_configured`). |
| Detection | Known relative paths under Program Files, or an injected winget probe. No probe ⇒ `installed: null`, `complete: false`. |
| Download | One HTTPS redirect, cancel via `AbortSignal`, non-installer content removed, hash mismatch removes the file. Hash match is not publisher trust. |
| Permission | `approvedSha256` must match the downloaded bytes or status is `permission_denied`. |
| Direct installer | Only files under `os.tmpdir()/rimvio-software-dl`. Spawn needs an injected runner or `allowDirectSpawn`. Exit code 0 without a detected install is failure. User data is not deleted. |
| Signature | `signaturePolicy: require` blocks unless signed. `prefer` blocks unless signed or `confirmUnverifiedSignature`. |
| Launch | Runs only with `confirmLaunch` and a known exe. Smoke start is not task success. |
| Capability | `hubActionReady` and `userTaskReady` stay false. |
| UI | Desktop chip shows the lifecycle chain. Install copy says the user task is separate. |

## Not claimed

- Live winget install, live download, or live Authenticode on this machine
- Web-search discovery
- A video-edit Hub Action appearing because Shotcut or LibreOffice was selected
- Full uninstall-registry inventory
- UAC automation

## Test

`npm run test:agent-phase26-software-acquisition`

Phase 2.4 `npm run test:agent-phase24-software-install` must still pass.
