/**
 * Phase 13 execution — runs each planned node through the real Action runtime (`executeAction`),
 * one node at a time in DAG order. No hand-written step results.
 *
 * Honesty rules:
 * - ok = runtime `succeeded` AND `verified` (process exit alone is not success).
 * - `mock` = the Action ran on fixture data (real runtime, simulated data) → never counted as live.
 * - A step with no evidence id fails composition verification.
 * - Completed nodes are never re-run (idempotency key + stepResults dedupe).
 * - Steps needing confirmation/destructive permission stop at `awaiting_approval`; Studio never self-approves.
 */
import { decideReplan, verifyComposition } from "@/lib/action-platform/action-composition/engine";
import type { CompositionNode, CompositionRun, RunCostLine } from "@/lib/action-platform/action-composition/types";
import type { ExecuteOptions } from "@/lib/action-platform/runtime";
import type { ActionManifest, ExecutionRecord } from "@/lib/action-platform/types";

export type CompositionGateOutcome =
  | { kind: "record"; record: ExecutionRecord; usage?: NonNullable<CompositionRun["stepResults"][number]["usage"]> }
  | { kind: "needs_approval"; reason: string; display: string; pricePlanId: string | null }
  | { kind: "blocked"; code: string; reason: string };

/**
 * Phase 14 hook: license, security, price, approval and billing for network-supplied Actions. Optional — without it
 * the engine behaves exactly as in Phase 13.
 */
export type CompositionNetworkGate = {
  preflight(input: { run: CompositionRun; nodes: CompositionNode[]; manifests: ActionManifest[] }): Promise<{
    costs: RunCostLine[];
    blocked: Array<{ nodeId: string; actionId: string; code: string; reason: string }>;
    awaiting: NonNullable<CompositionRun["network"]>["awaiting"];
  }>;
  run(input: {
    manifest: ActionManifest;
    input: Record<string, unknown>;
    options: ExecuteOptions;
    run: CompositionRun;
    node: CompositionNode;
  }): Promise<CompositionGateOutcome>;
};

export type CompositionExecDeps = {
  gate?: CompositionNetworkGate;
  getManifest: (actionId: string) => Promise<ActionManifest | null>;
  execute: (manifest: ActionManifest, input: Record<string, unknown>, options?: ExecuteOptions) => Promise<ExecutionRecord>;
  isCancelled?: () => Promise<boolean>;
  onProgress?: (run: CompositionRun) => Promise<void>;
  actorId?: string;
  /** Only honoured when run.approval.approvedAt is set. */
  allowDestructive?: boolean;
  execOptions?: Omit<ExecuteOptions, "idempotencyKey" | "actorId" | "approvedDestructive">;
};

const MAX_ATTEMPTS_PER_NODE = 2;

function schemaProps(manifest: ActionManifest): string[] {
  const props = (manifest.inputSchema as { properties?: Record<string, unknown> } | null)?.properties;
  return props ? Object.keys(props) : [];
}

/**
 * Explicit mapping only: user-stated knownInputs + same-named outputs of earlier steps.
 * Unmatched required inputs are left absent so the runtime schema gate rejects them (never invented).
 */
export function buildNodeInput(
  manifest: ActionManifest,
  run: CompositionRun,
  node: CompositionNode,
  priorOutputs: Record<string, unknown>,
): Record<string, unknown> {
  const keys = new Set(schemaProps(manifest));
  const input: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(run.understanding?.knownInputs ?? {})) {
    if (keys.has(key)) input[key] = value;
  }
  for (const [key, value] of Object.entries(priorOutputs)) {
    if (keys.has(key) && input[key] === undefined) input[key] = value;
  }
  for (const [key, source] of Object.entries(node.inputMapping)) {
    if (keys.has(key) && priorOutputs[source] !== undefined) input[key] = priorOutputs[source];
  }
  return input;
}

export function approvalReasonsFor(manifests: ActionManifest[]): string[] {
  const reasons: string[] = [];
  for (const manifest of manifests) {
    for (const permission of manifest.permissions) {
      if (permission.destructive || permission.requiresConfirmation || permission.risk === "critical") {
        reasons.push(`${manifest.id}: ${permission.label} (${permission.risk})`);
      }
    }
  }
  return reasons;
}

export async function executeCompositionRun(run: CompositionRun, deps: CompositionExecDeps): Promise<CompositionRun> {
  const plan = run.plan;
  if (!plan || !plan.validation.ok) {
    run.status = "failed";
    run.message = plan ? plan.validation.issues.join("; ") : "no plan";
    return run;
  }

  const manifests: ActionManifest[] = [];
  for (const node of plan.nodes) {
    const manifest = await deps.getManifest(node.actionId);
    if (manifest) manifests.push(manifest);
  }
  const reasons = approvalReasonsFor(manifests);
  const approved = Boolean(run.approval?.approvedAt);
  if (reasons.length && !approved) {
    run.approval = { required: true, reasons, approvedAt: null, approvedBy: null };
    run.replanLog.push({ at: new Date().toISOString(), decision: "REQUEST_APPROVAL", reason: reasons.join("; ") });
    run.status = "awaiting_approval";
    run.message = "approval required before executing — nothing was run";
    return run;
  }

  if (deps.gate) {
    const pre = await deps.gate.preflight({ run, nodes: plan.nodes, manifests });
    run.network = { costs: pre.costs, approvals: run.network?.approvals ?? {}, awaiting: pre.awaiting };
    if (pre.blocked.length) {
      const detail = pre.blocked.map((row) => `${row.actionId}: ${row.code} (${row.reason})`).join("; ");
      run.replanLog.push({ at: new Date().toISOString(), decision: "STOP_AND_REPORT", reason: `blocked before execution: ${detail}` });
      run.status = "failed";
      run.message = `blocked before execution — nothing was run: ${detail}`;
      return run;
    }
    if (pre.awaiting.length) {
      const detail = pre.awaiting.map((row) => `${row.actionId} ${row.display}`).join("; ");
      run.replanLog.push({ at: new Date().toISOString(), decision: "REQUEST_APPROVAL", reason: `paid Actions need your approval: ${detail}` });
      run.status = "awaiting_approval";
      run.message = `paid Actions need your approval before anything runs: ${detail}`;
      return run;
    }
  }

  run.status = "executing";
  const priorOutputs: Record<string, unknown> = {};
  for (const step of run.stepResults) {
    if (step.ok && step.output) Object.assign(priorOutputs, step.output);
  }

  for (const node of plan.nodes) {
    if (deps.isCancelled && (await deps.isCancelled())) {
      run.status = "cancelled";
      run.message = "cancelled";
      return run;
    }
    if (run.stepResults.some((row) => row.nodeId === node.id && row.ok)) continue; // never re-run a completed side effect

    const manifest = manifests.find((row) => row.id === node.actionId);
    if (!manifest) {
      run.stepResults.push({
        nodeId: node.id,
        actionId: node.actionId,
        ok: false,
        mock: false,
        message: "Action manifest not found or not published",
        evidenceRefs: [],
      });
      run.status = "failed";
      run.replanLog.push({ at: new Date().toISOString(), decision: "STOP_AND_REPORT", reason: "manifest missing" });
      break;
    }

    let lastError = "";
    let finished = false;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_NODE; attempt += 1) {
      const input = buildNodeInput(manifest, run, node, priorOutputs);
      if (approved) {
        for (const permission of manifest.permissions) {
          if (permission.requiresConfirmation) input.confirmation = true;
        }
      }
      const started = Date.now();
      let record: ExecutionRecord;
      let gateUsage: NonNullable<CompositionRun["stepResults"][number]["usage"]> | undefined;
      try {
        const execOptions: ExecuteOptions = {
          ...deps.execOptions,
          actorId: deps.actorId ?? "studio-composition",
          approvedDestructive: approved && Boolean(deps.allowDestructive),
          idempotencyKey: `${run.id}:${node.id}`,
        };
        if (deps.gate) {
          const outcome = await deps.gate.run({ manifest, input, options: execOptions, run, node });
          if (outcome.kind === "needs_approval") {
            run.network = run.network ?? { costs: [], approvals: {}, awaiting: [] };
            run.network.awaiting = [{ nodeId: node.id, actionId: node.actionId, reason: outcome.reason, display: outcome.display, pricePlanId: outcome.pricePlanId }];
            run.replanLog.push({ at: new Date().toISOString(), decision: "REQUEST_APPROVAL", reason: `${node.actionId}: ${outcome.reason}` });
            run.status = "awaiting_approval";
            run.message = `${node.actionId} needs a (new) cost approval: ${outcome.reason}`;
            return run;
          }
          if (outcome.kind === "blocked") {
            run.stepResults.push({
              nodeId: node.id,
              actionId: node.actionId,
              ok: false,
              mock: false,
              message: `blocked: ${outcome.code} (${outcome.reason})`,
              evidenceRefs: [],
              attempts: attempt,
            });
            run.replanLog.push({ at: new Date().toISOString(), decision: "STOP_AND_REPORT", reason: `${node.actionId}: blocked ${outcome.code}` });
            run.status = "failed";
            run.message = `step ${node.id} (${node.actionId}) blocked: ${outcome.code} (${outcome.reason})`;
            return run;
          }
          record = outcome.record;
          gateUsage = outcome.usage;
        } else {
          record = await deps.execute(manifest, input, execOptions);
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : "execution threw";
        run.replanLog.push({
          at: new Date().toISOString(),
          decision: attempt < MAX_ATTEMPTS_PER_NODE ? "RETRY" : "STOP_AND_REPORT",
          reason: `${node.actionId}: ${lastError}`,
        });
        continue;
      }
      const durationMs = Date.now() - started;
      const ok = record.status === "succeeded" && record.verified === true;
      if (ok) {
        Object.assign(priorOutputs, record.output);
        node.measuredMs = durationMs;
        run.stepResults.push({
          nodeId: node.id,
          actionId: node.actionId,
          ok: true,
          mock: record.dataMode === "fixture",
          message: `${record.status} verified (${record.dataMode})`,
          evidenceRefs: record.evidenceId ? [record.evidenceId] : [],
          executionId: record.id,
          durationMs,
          attempts: attempt,
          output: record.output,
          ...(gateUsage ? { usage: gateUsage } : {}),
        });
        finished = true;
        break;
      }
      const sameError = lastError !== "" && lastError === (record.failureReason ?? "");
      lastError = record.failureReason ?? `status=${record.status} verified=${record.verified}`;
      const completedNodeIds = run.stepResults.filter((row) => row.ok).map((row) => row.nodeId);
      const decision = decideReplan({
        failedActionId: node.actionId,
        completedNodeIds,
        hasFallback: false,
        needsApproval: false,
        sameError,
      });
      run.replanLog.push({
        at: new Date().toISOString(),
        decision: attempt < MAX_ATTEMPTS_PER_NODE && !sameError ? "RETRY" : decision.decision,
        reason: `${node.actionId}: ${lastError}`,
      });
      if (sameError || attempt === MAX_ATTEMPTS_PER_NODE) {
        run.stepResults.push({
          nodeId: node.id,
          actionId: node.actionId,
          ok: false,
          mock: record.dataMode === "fixture",
          message: lastError,
          evidenceRefs: record.evidenceId ? [record.evidenceId] : [],
          executionId: record.id,
          durationMs,
          attempts: attempt,
          ...(gateUsage ? { usage: gateUsage } : {}),
        });
        break;
      }
    }

    if (!finished) {
      if (!run.stepResults.some((row) => row.nodeId === node.id)) {
        run.stepResults.push({
          nodeId: node.id,
          actionId: node.actionId,
          ok: false,
          mock: false,
          message: lastError || "failed",
          evidenceRefs: [],
          attempts: MAX_ATTEMPTS_PER_NODE,
        });
      }
      run.status = "failed";
      run.message = `step ${node.id} (${node.actionId}) failed: ${lastError}`;
      // Downstream nodes depend on this one — stop; completed side effects are preserved, not re-run.
      break;
    }
    run.updatedAt = new Date().toISOString();
    if (deps.onProgress) await deps.onProgress(run);
  }

  run.status = "verifying";
  const verdict = verifyComposition({ plan, stepResults: run.stepResults });
  run.finalVerification = verdict;
  const anyFailed = run.stepResults.some((row) => !row.ok);
  if (verdict.ok && !anyFailed) {
    run.status = "completed";
    const live = run.stepResults.filter((row) => !row.mock).length;
    run.message = `${run.stepResults.length} steps verified (${live} live, ${run.stepResults.length - live} fixture)`;
  } else {
    run.status = "failed";
    run.message = verdict.detail;
  }
  return run;
}
