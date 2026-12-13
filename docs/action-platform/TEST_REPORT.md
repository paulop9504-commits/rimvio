# Test report

Command: `npm run test:action-platform`

Result: `test-action-platform: ok` (local run after system.shutdown MVP).

## Covered

- Fixture E2E (`commerce.price-compare`, `research.sector-brief`)
- Hub-only Agent (no Studio / no OS spawn in `agent.ts`)
- **system.shutdown** NL phrases → same Action
- Permission / confirmation gates
- Dry Run does not power off (`machinePoweredOff: false`)
- Evidence for windows-local
- Composer never auto-adds shutdown to unrelated plans
- New Registry publish visible via `listActions`
- Hub lifecycle: `system.shutdown` published succeeds, disabled/deleted fail with **0** `executeAction` dispatches and Evidence, republish succeeds
- `research.stock-brief` mock ≠ live; missing API key fails; Hub disable → Runtime 0; live Yahoo path succeeds only when quotes verify (otherwise failed/partial, not fixture-as-live)

## Not claimed done by these tests

- Live force-reboot of the developer machine
- Non-Windows real shutdown
- Hub DB Registry
