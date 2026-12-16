import { writeAudit } from "@/lib/action-platform/action-network/audit";
import {
  DEFAULT_BILLING_POLICY,
  checkApproval,
  countFailedAttempts,
  decideBillable,
  findSettledUsage,
  runKey,
  usageKey,
  verifyStatusOf,
  type BillingPolicy,
} from "@/lib/action-platform/action-network/attribution";
import {
  authorizeCharge,
  captureCharge,
  createCharge,
  paymentProvider,
  voidCharge,
  type PaymentProvider,
} from "@/lib/action-platform/action-network/billing";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { checkLicense } from "@/lib/action-platform/action-network/licensing";
import { quoteFor, type Quote } from "@/lib/action-platform/action-network/pricing";
import { compareSemver, listPublications } from "@/lib/action-platform/action-network/publishing";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type { ChargeRecord, LicenseRecord, PublicationRecord, UsageEvent } from "@/lib/action-platform/action-network/types";
import { distributionAllowed } from "@/lib/action-platform/action-trust/engine";
import { loadGovernanceRecord } from "@/lib/action-platform/action-trust/store";
import { newId } from "@/lib/action-platform/ids";
import { executeAction, readExecution, type ExecuteOptions } from "@/lib/action-platform/runtime";
import type { ActionManifest, ExecutionRecord } from "@/lib/action-platform/types";

/* ------------------------------------------------------------------------------------------------
 * Access evaluation: the single answer to "may this user run this network Action, and at what price?".
 * Used by the execution gate below and by Phase 13 discovery (catalog ranking, cost preview).
 * ---------------------------------------------------------------------------------------------- */

export type AccessBlockCode =
  | "not_published"
  | "security_blocked"
  | "license_invalid"
  | "creator_inactive"
  | "version_not_found";

export type NetworkAccess =
  | { listed: false }
  | {
      listed: true;
      allowed: true;
      publication: PublicationRecord;
      license: LicenseRecord;
      quote: Quote;
    }
  | {
      listed: true;
      allowed: false;
      code: AccessBlockCode;
      reason: string;
      publication: PublicationRecord | null;
      license: LicenseRecord | null;
      quote: Quote | null;
    };

export async function evaluateNetworkAccess(
  store: NetworkStore,
  input: { actionId: string; version?: string | null; userId: string; quantity?: number; at?: string },
): Promise<NetworkAccess> {
  const pubs = await listPublications(store, { actionId: input.actionId });
  if (pubs.length === 0) return { listed: false };

  const live = pubs.filter((row) => row.state === "PUBLISHED");
  const pub = input.version ? pubs.find((row) => row.version === input.version) : live.sort((a, b) => compareSemver(b.version, a.version))[0];
  const blocked = (code: AccessBlockCode, reason: string, extra: Partial<Extract<NetworkAccess, { allowed: false }>> = {}): NetworkAccess => ({
    listed: true,
    allowed: false,
    code,
    reason,
    publication: pub ?? null,
    license: null,
    quote: null,
    ...extra,
  });

  if (!pub) return blocked("version_not_found", "no such published version");
  if (pub.state === "RESTRICTED" || pub.state === "SUSPENDED") return blocked("security_blocked", `publication ${pub.state}`);
  if (pub.state !== "PUBLISHED") return blocked("not_published", `publication state ${pub.state}`);

  const creator = await store.get("creators", pub.creatorId);
  if (!creator || creator.status !== "active") return blocked("creator_inactive", "creator account is not active");

  const governance = await loadGovernanceRecord(pub.actionId, pub.version);
  if (!governance) return blocked("security_blocked", "no governance record for this version");
  const gate = distributionAllowed(governance);
  if (!gate.allow) return blocked("security_blocked", gate.reason);

  const license = await checkLicense(store, { actionId: pub.actionId, version: pub.version, userId: input.userId, at: input.at });
  if (!license.valid || !license.license) {
    // Price is public listing information: show it even before the user has accepted the license.
    const publicQuote = await quoteFor(store, { actionId: pub.actionId, quantity: input.quantity, at: input.at }).catch(() => null);
    return blocked("license_invalid", license.reason, { license: license.license, quote: publicQuote });
  }

  const quote = await quoteFor(store, { actionId: pub.actionId, quantity: input.quantity, at: input.at });
  return { listed: true, allowed: true, publication: pub, license: license.license, quote };
}

/* ------------------------------------------------------------------------------------------------
 * Execution gate
 * ---------------------------------------------------------------------------------------------- */

export type NetworkRunInput = {
  store: NetworkStore;
  userId: string;
  manifest: ActionManifest;
  input: Record<string, unknown>;
  planId?: string | null;
  nodeId?: string | null;
  /** Caller-chosen retry key; same key never bills twice. */
  clientKey?: string | null;
  approvalId?: string | null;
  quantity?: number;
  execOptions?: ExecuteOptions;
  policy?: BillingPolicy;
  provider?: PaymentProvider;
  /** Defaults to the real runtime. Only composition adapters pass this. */
  execute?: (manifest: ActionManifest, input: Record<string, unknown>, options: ExecuteOptions) => Promise<ExecutionRecord>;
};

export type NetworkRunResult =
  | { outcome: "passthrough"; execution: ExecutionRecord }
  | { outcome: "blocked"; code: string; reason: string; quote: Quote | null }
  | { outcome: "needs_approval"; reason: string; quote: Quote }
  | { outcome: "executed" | "replayed"; execution: ExecutionRecord | null; usage: UsageEvent; charge: ChargeRecord | null; quote: Quote };

const inflight = new Map<string, Promise<NetworkRunResult>>();

/**
 * license -> security -> price -> approval -> authorize -> REAL execution -> verify -> capture|void -> usage -> ledger.
 * Actions that were never listed on the network (built-ins, legacy) pass straight through unchanged.
 */
export function executeNetworkAction(run: NetworkRunInput): Promise<NetworkRunResult> {
  const base = runKey({ userId: run.userId, actionId: run.manifest.id, planId: run.planId ?? null, nodeId: run.nodeId ?? null, clientKey: run.clientKey });
  const pending = inflight.get(base);
  if (pending) return pending;
  const promise = runGate(run, base).finally(() => inflight.delete(base));
  inflight.set(base, promise);
  return promise;
}

async function auditBlocked(run: NetworkRunInput, code: string, reason: string): Promise<void> {
  await writeAudit(run.store, {
    actor: { id: run.userId, role: "user" },
    event: "execution.blocked",
    entityType: "action",
    entityId: run.manifest.id,
    detail: { version: run.manifest.version, code, reason, planId: run.planId ?? null, nodeId: run.nodeId ?? null },
  });
}

async function replay(run: NetworkRunInput, usage: UsageEvent, quote: Quote): Promise<NetworkRunResult> {
  const execution = usage.executionId ? await readExecution(usage.executionId) : null;
  const charge = usage.chargeId ? ((await run.store.get("charges", usage.chargeId)) as unknown as ChargeRecord | null) : null;
  return { outcome: "replayed", execution, usage, charge, quote };
}

async function runGate(run: NetworkRunInput, base: string): Promise<NetworkRunResult> {
  const { store, userId, manifest } = run;
  const exec = run.execute ?? executeAction;
  const planId = run.planId ?? null;
  const nodeId = run.nodeId ?? null;
  const policy = run.policy ?? DEFAULT_BILLING_POLICY;

  const access = await evaluateNetworkAccess(store, { actionId: manifest.id, version: manifest.version, userId, quantity: run.quantity });
  if (!access.listed) {
    return { outcome: "passthrough", execution: await exec(manifest, run.input, { ...run.execOptions, actorId: userId, idempotencyKey: run.execOptions?.idempotencyKey ?? base }) };
  }

  const settled = await findSettledUsage(store, base);
  if (settled) {
    const quote = access.listed && access.allowed ? access.quote : await quoteFor(store, { actionId: manifest.id, quantity: settled.quantity });
    return replay(run, settled, quote);
  }

  if (!access.allowed) {
    await auditBlocked(run, access.code, access.reason);
    return { outcome: "blocked", code: access.code, reason: access.reason, quote: access.quote };
  }

  const { quote, publication, license } = access;
  let provider: PaymentProvider | null = null;
  let approvalId: string | null = null;
  if (!quote.free) {
    const check = await checkApproval(store, { approvalId: run.approvalId, userId, actionId: manifest.id, version: manifest.version, quote, planId, nodeId });
    if (!check.ok) {
      await auditBlocked(run, "approval_required", check.reason);
      return { outcome: "needs_approval", reason: check.reason, quote };
    }
    approvalId = check.approval?.id ?? null;
    provider = run.provider ?? paymentProvider();
    if (provider.mode === "not_connected") {
      await auditBlocked(run, "provider_not_connected", "paid Action cannot run without a payment provider");
      return { outcome: "blocked", code: "provider_not_connected", reason: "no payment provider is connected, so paid Actions cannot run", quote };
    }
  }

  const usageId = newId("use");
  const scope = { userId, actionId: manifest.id, planId, nodeId };
  const usageRow = (patch: Partial<UsageEvent> & Pick<UsageEvent, "idempotencyKey" | "execStatus" | "verifyStatus" | "billable" | "billableReason">): Record<string, unknown> => ({
    id: usageId,
    userId,
    executionId: null,
    planId,
    nodeId,
    actionId: manifest.id,
    actionVersion: manifest.version,
    creatorId: publication.creatorId,
    licenseId: license.id,
    pricePlanId: quote.pricePlanId,
    quantity: quote.quantity,
    amountMinor: 0,
    currency: quote.currency ?? "KRW",
    chargeId: null,
    createdAt: new Date().toISOString(),
    ...patch,
  });

  let charge: ChargeRecord | null = null;
  if (!quote.free && provider) {
    charge = await store.transaction((tx) =>
      createCharge(tx, provider!, {
        usageId,
        userId,
        creatorId: publication.creatorId,
        actionId: manifest.id,
        amountMinor: quote.amountMinor,
        currency: quote.currency!,
        approvalId,
      }),
    );
    const auth = await authorizeCharge(store, provider, charge.id);
    if (!auth.ok) {
      const failedAttempts = await countFailedAttempts(store, scope, base);
      await store.insert(
        "usageEvents",
        usageRow({
          idempotencyKey: usageKey(base, false, failedAttempts),
          execStatus: "blocked",
          verifyStatus: "not_run",
          billable: false,
          billableReason: `payment_authorization_failed:${auth.reason}`,
          chargeId: charge.id,
        }),
      );
      await auditBlocked(run, "payment_authorization_failed", auth.reason);
      return { outcome: "blocked", code: "payment_authorization_failed", reason: auth.reason, quote };
    }
    charge = auth.charge;
  }

  let record: ExecutionRecord;
  try {
    record = await exec(manifest, run.input, { ...run.execOptions, actorId: userId, idempotencyKey: base });
  } catch (error) {
    if (charge && provider) await voidCharge(store, provider, charge.id, "execution_threw");
    const failedAttempts = await countFailedAttempts(store, scope, base);
    await store.insert(
      "usageEvents",
      usageRow({
        idempotencyKey: usageKey(base, false, failedAttempts),
        execStatus: "failed",
        verifyStatus: "not_run",
        billable: false,
        billableReason: "execution_threw",
        chargeId: charge?.id ?? null,
      }),
    );
    throw error;
  }

  const facts = { status: record.status, verified: record.verified, dataMode: record.dataMode };
  const raw = decideBillable(facts, policy);
  const decision = quote.free && record.status !== "failed" ? { billable: false, reason: "free_action" } : raw;
  const settledOutcome = decision.billable || (record.status === "succeeded" && record.verified);
  const failedAttempts = settledOutcome ? 0 : await countFailedAttempts(store, scope, base);
  const inserted = await store.insert(
    "usageEvents",
    usageRow({
      idempotencyKey: usageKey(base, settledOutcome, failedAttempts),
      executionId: record.id,
      execStatus: record.status,
      verifyStatus: verifyStatusOf(facts),
      billable: decision.billable,
      billableReason: decision.reason,
      amountMinor: decision.billable ? quote.amountMinor : 0,
      chargeId: charge?.id ?? null,
    }),
  );
  const usage = inserted.row as unknown as UsageEvent;

  if (!inserted.inserted) {
    // A concurrent attempt already produced the billable usage for this key: this one must not bill.
    if (charge && provider) await voidCharge(store, provider, charge.id, "duplicate_run_key");
    return replay(run, usage, quote);
  }

  if (charge && provider) {
    if (decision.billable) {
      try {
        charge = await captureCharge(store, provider, charge.id);
      } catch (error) {
        await writeAudit(store, {
          actor: { id: "system", role: "system" },
          event: "charge.capture_failed",
          entityType: "charge",
          entityId: charge.id,
          detail: { message: error instanceof Error ? error.message : "capture failed", usageId },
        });
        charge = ((await store.get("charges", charge.id)) as unknown as ChargeRecord | null) ?? charge;
      }
    } else {
      charge = await voidCharge(store, provider, charge.id, decision.reason);
    }
  }
  return { outcome: "executed", execution: record, usage, charge, quote };
}

export function assertAllowed(result: NetworkRunResult): asserts result is Exclude<NetworkRunResult, { outcome: "blocked" | "needs_approval" }> {
  if (result.outcome === "blocked") throw new NetworkError(result.code === "security_blocked" ? "security_blocked" : result.code === "provider_not_connected" ? "provider_not_connected" : "license_invalid", result.reason);
  if (result.outcome === "needs_approval") throw new NetworkError("approval_required", result.reason);
}
