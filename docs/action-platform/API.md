# Action Platform API

All routes run on the Node.js runtime and read the local file store.

| Method | Path | Body | Result |
|---|---|---|---|
| POST | `/api/platform/agent/run` | `{ utterance, actorId? }` | Agent run via Hub Discovery → Compose → Schema → Runtime → Evidence. `ok` is true only when verification passed. Fixture `dataMode` is not live. Never executes Studio project source. See [`E2E_ACTION_EXECUTION_MVP.md`](./E2E_ACTION_EXECUTION_MVP.md). |
| GET | `/api/platform/hub/actions` | | Action cards and usage stats |
| GET | `/api/platform/hub/actions/:actionId` | | Manifest, stats, rating note |
| GET | `/api/platform/executions/:executionId/artifact` | | xlsx if that execution is verified, otherwise 404 |
| GET | `/api/platform/creator/contributions` | | Call counts. `implemented: false` for payouts |
| GET/POST | `/api/platform/studio/projects` | `{ name? }` | List or create |
| GET/DELETE | `/api/platform/studio/projects/:projectId` | DELETE `{ confirm: "delete-project" }` | Files and latest release, or delete |
| PUT | `/api/platform/studio/projects/:projectId/files` | `{ path, contents }` | Save one file |
| POST | `/api/platform/studio/projects/:projectId/agent` | `{ utterance }` | Legacy coding agent (orchestrator wrapper) |
| GET/POST | `/api/platform/studio/projects/:projectId/agent/tasks` | `{ utterance, mode?, maxIterations? }` | List / start persistent coding-agent task |
| GET | `/api/platform/studio/projects/:projectId/agent/tasks/:taskId` | | Task + events |
| GET | `/api/platform/studio/projects/:projectId/agent/tasks/:taskId/events` | SSE | Live agent events |
| POST | `/api/platform/studio/projects/:projectId/agent/tasks/:taskId/control` | `{ action: pause\|resume\|cancel\|restore_checkpoint\|switch_model, checkpointId? }` | Task control |
| GET | `/api/platform/hybrid/status` | `?env=&online=` | Runtime adapter + Local Hub count |
| POST | `/api/platform/studio/projects/:projectId/test` | | Guideline and execution |
| POST | `/api/platform/studio/projects/:projectId/publish` | `{ approvePublish: true }` | Publish a verified release |

Errors return `{ ok: false, message }`.
