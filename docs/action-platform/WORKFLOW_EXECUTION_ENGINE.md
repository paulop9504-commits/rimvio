# Workflow Execution Engine

**Date:** 2026-12-15 (Asia/Seoul)

Integrated into existing `executeCompositionPlan` — not a new Agent Runtime.

## Audit

| Piece | Level |
|---|---|
| Composition DAG | Exists (`CompositionPlan`, topo order, `inputMapping`) |
| Dataflow | Key copy via `shapeInputForAction`; weak explicit schema check |
| Checkpoint | None |
| Recovery | One replan + `alternative_to`; completed nodes were re-run on a new plan |
| Evidence | Per execution + composition evidence |

## Added

- `validateWorkflowDataflow` — blocks `schema_mismatch` / missing deps **before** Runtime
- `applyStepInputMappings` — step output → next input
- `WorkflowCheckpoint` file store (`workflows/*.json`)
- Resume skips `completed` nodes
- Downstream of a failed dependency is `skipped` (`dependency_failed`)
- `ProductAgentRun.composition.workflow` + Desktop shell node line

## Modes

Checkpoint `executionMode` is `dry-run` when `dryRun=true`. Otherwise it follows action `dataMode`: all `fixture` stays `fixture`, all `live` becomes `real`, a mix is `mixed`. Fixture is not labeled real. `completedForReal` still comes from the existing desktop contract, not from the checkpoint label.

A failed node after a completed node sets workflow status `recovery_required`. Resume is explicit via `resumeCheckpoint`. Completed nodes are not re-executed. Keys whose evidence value is `[redacted]` (secret-like names such as `token`) are not copied into the next input.

## Not claimed

- Safe parallel execution (sequential topo remains)
- An LLM executing generated code or bypassing the permission gateway
- Live 20-CSV graph smoke beyond Phase 2.3 single Action
- Infinite retry (resume is explicit, and non-idempotent actions are not blindly retried)
- Exactly-once payment or force-killing an in-flight external operation
- Chart generation or a separate error-row sheet

## Phase 2.5.1

Pause, cancel, and resume stay on `executeCompositionPlan`. Desktop `workflow-control` posts `{ op, workflowId }` to `/api/platform/workflow/control`. The renderer does not get a checkpoint path.

- Pause and cancel are observed between nodes. The active handler is not force-killed. Cancel means `cancellation_requested`, not proof that an external effect stopped.
- Resume drops the control file, refuses `cancelled → running` and `completed → running`, and does not rerun `completed` nodes. Desktop resume calls `applyWorkflowControl`, which loads the saved plan and re-enters `executeCompositionPlan`.
- Desktop status reads the checkpoint. The panel lists each node’s step, action, status, attempts, failure reason, and evidence id, with completed, failed, and pending counts. Fixture and dry-run stay labeled. A checkpoint is not proof the effect happened. The only control buttons are pause, resume, and cancel.
- A failed idempotency record is not replayed as success. The workflow cache key includes the attempt, so the same `planId` can retry a failed node.
- `executionPolicy` on the Action manifest decides a failed-node retry. Idempotent `safe_retry` may run again. Non-idempotent and unknown policies wait for `confirmSideEffectRetry` or `externalStateVerified`. Desktop IPC does not send those flags. A missing policy still blocks ids that look like pay, install, delete, email, publish, or shutdown. An invalid policy fails manifest validation, so the handler is not called.
- The same policy gates a second attempt inside one `executeAction` call. `maxAttempts` does not override it. A blocked in-process retry is recorded on the failure reason and does not set `retried`. An undeclared fixture such as `research.sector-brief` can still use its attempt budget.
- A failed side-effecting node is `manual_recovery` with `compensate_unsupported`. No refund or substitute handler runs. Completed nodes stay completed. An ordinary verify failure may still use one registered `alternative_to`.
- Arrays and objects are hashed files next to the checkpoint. A hash mismatch is `artifact_corrupted`. Secret-like keys are stored as `[redacted]`.
- `validateProposedWorkflow` rejects unknown actions, cycles, and self-dependencies before any handler. It does not run generated code.
- `runProductAgent({ proposedWorkflow })` converts a valid proposal into a `CompositionPlan` and executes that plan. A rejected proposal does not call handlers. Action version, permissions, and retry policy come from the registry manifest. Desktop IPC does not accept a proposed graph.
- `summarizeWorkflowPermissions` is a summary. `requiresPerActionGate` stays true.
- A workflow approval is a fingerprint of plan id, action ids, versions, mappings, and permission flags, plus an expiry. Changing the plan makes that approval `approval_mismatch`. Resuming a checkpoint against a different plan is `plan_changed`. The per-action destructive check still runs. Approval is not required unless the caller sets `requireWorkflowApproval` or passes an approval object.

## Verified (2026-12-15, Asia/Seoul)

Exit 0:

- `npm run test:workflow-execution-engine` — resume, pause, cancel, durable data, execution policy, proposed workflows, and approval binding (missing, expired, and a changed permission flag do not call handlers; a changed plan cannot resume)
- `npm run test:action-platform` — action platform, hub extensibility, local hub invoke, A2/A3, phase 1–3, cross-platform, P0, phase 2.1
- `npm run test:agent-phase22-windows-paint-real` through `test:agent-phase27-capability-engine`

Not run: Desktop UI click-through, Paint UI live smoke, CSV folder live smoke, winget install, a restarted Desktop recovering a checkpoint.
