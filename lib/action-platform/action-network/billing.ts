import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { writeAudit } from "@/lib/action-platform/action-network/audit";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { ACCOUNTS, isSalesAccount, periodOf, postJournal } from "@/lib/action-platform/action-network/ledger";
import { assertCurrency, assertNonNegativeMinor, splitMinor } from "@/lib/action-platform/action-network/money";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import {
  CHARGE_TRANSITIONS,
  type ChargeRecord,
  type ChargeStatus,
  type LedgerEntry,
  type ProviderMode,
} from "@/lib/action-platform/action-network/types";
import { newId } from "@/lib/action-platform/ids";

/* ------------------------------------------------------------------------------------------------
 * Provider port. Nothing in this file moves real money. A real adapter (Stripe, Toss Payments, ...)
 * implements PaymentProvider with mode "live"; until one is wired, `paymentProvider()` returns
 * NotConnectedProvider and every paid run fails closed.
 * ---------------------------------------------------------------------------------------------- */

export type ProviderRequest = {
  chargeId: string;
  amountMinor: number;
  currency: string;
  userId: string;
  providerRef: string | null;
  idempotencyKey: string;
};

export type ProviderResult = { ok: boolean; providerRef?: string; feeMinor?: number; error?: string };

export interface PaymentProvider {
  readonly id: string;
  readonly mode: ProviderMode;
  authorize(request: ProviderRequest): Promise<ProviderResult>;
  capture(request: ProviderRequest): Promise<ProviderResult>;
  void(request: ProviderRequest): Promise<ProviderResult>;
  refund(request: ProviderRequest): Promise<ProviderResult>;
}

export class NotConnectedProvider implements PaymentProvider {
  readonly id = "none";
  readonly mode = "not_connected" as const;

  constructor(readonly reason: string = "no payment provider configured") {}

  private fail(): Promise<ProviderResult> {
    return Promise.resolve({ ok: false, error: `provider_not_connected: ${this.reason}` });
  }

  authorize = () => this.fail();
  capture = () => this.fail();
  void = () => this.fail();
  refund = () => this.fail();
}

/**
 * SIMULATED. Moves no money and is not a payment provider: it exists so the billing state machine, ledger and
 * settlement math can run end to end in development and tests. Charges made through it are stamped
 * providerMode="simulated" and are never counted as confirmed revenue or payable for real payout.
 */
export class SimulatedPaymentProvider implements PaymentProvider {
  readonly id = "simulated";
  readonly mode = "simulated" as const;

  constructor(
    private readonly options: { feeBps?: number; declineUserIds?: string[] } = {},
  ) {}

  private ref(request: ProviderRequest, step: string): string {
    return `sim_${createHash("sha256").update(`${step}:${request.idempotencyKey}`).digest("hex").slice(0, 16)}`;
  }

  async authorize(request: ProviderRequest): Promise<ProviderResult> {
    if (this.options.declineUserIds?.includes(request.userId)) return { ok: false, error: "simulated_decline" };
    return { ok: true, providerRef: this.ref(request, "auth") };
  }

  async capture(request: ProviderRequest): Promise<ProviderResult> {
    const feeBps = this.options.feeBps ?? 290;
    const feeMinor = Math.round((request.amountMinor * feeBps) / 10_000);
    return { ok: true, providerRef: request.providerRef ?? this.ref(request, "cap"), feeMinor };
  }

  async void(request: ProviderRequest): Promise<ProviderResult> {
    return { ok: true, providerRef: request.providerRef ?? this.ref(request, "void") };
  }

  async refund(request: ProviderRequest): Promise<ProviderResult> {
    return { ok: true, providerRef: this.ref(request, "refund") };
  }
}

let providerOverride: PaymentProvider | null = null;

/** Test/bootstrap hook. Pass null to restore env-based resolution. */
export function setPaymentProvider(provider: PaymentProvider | null): void {
  providerOverride = provider;
}

export function paymentProvider(): PaymentProvider {
  if (providerOverride) return providerOverride;
  const name = process.env.RIMVIO_PAYMENT_PROVIDER?.trim().toLowerCase();
  if (name === "simulated") {
    if (process.env.NODE_ENV === "production" || process.env.RIMVIO_NETWORK_ALLOW_SIMULATED !== "1") {
      return new NotConnectedProvider("the simulated provider needs RIMVIO_NETWORK_ALLOW_SIMULATED=1 and is never allowed in production");
    }
    return new SimulatedPaymentProvider();
  }
  return new NotConnectedProvider(name ? `provider "${name}" has no adapter in this build` : "no payment provider configured");
}

/* ------------------------------------------------------------------------------------------------
 * Charge lifecycle
 * ---------------------------------------------------------------------------------------------- */

function toCharge(row: Record<string, unknown>): ChargeRecord {
  return row as unknown as ChargeRecord;
}

export async function getCharge(store: NetworkStore, id: string): Promise<ChargeRecord | null> {
  const row = await store.get("charges", id);
  return row ? toCharge(row) : null;
}

async function requireCharge(store: NetworkStore, id: string): Promise<ChargeRecord> {
  const charge = await getCharge(store, id);
  if (!charge) throw new NetworkError("not_found", "charge not found");
  return charge;
}

async function moveCharge(tx: NetworkStore, charge: ChargeRecord, to: ChargeStatus, patch: Record<string, unknown> = {}): Promise<ChargeRecord> {
  if (!CHARGE_TRANSITIONS[charge.status].includes(to)) {
    throw new NetworkError("invalid_transition", `charge ${charge.status} -> ${to} is not allowed`);
  }
  if (to === "CAPTURED" && charge.providerMode === "not_connected") {
    throw new NetworkError("provider_not_connected", "a charge without a provider can never be captured");
  }
  const row = await tx.update("charges", charge.id, { ...patch, status: to, updatedAt: new Date().toISOString() });
  return toCharge(row);
}

export type CreateChargeInput = {
  usageId: string;
  userId: string;
  creatorId: string;
  actionId: string;
  amountMinor: number;
  currency: string;
  approvalId: string | null;
};

export async function createCharge(tx: NetworkStore, provider: PaymentProvider, input: CreateChargeInput): Promise<ChargeRecord> {
  const amountMinor = assertNonNegativeMinor(input.amountMinor, "amountMinor");
  if (amountMinor === 0) throw new NetworkError("validation_failed", "a charge must be positive; free runs have no charge");
  const now = new Date().toISOString();
  const result = await tx.insert("charges", {
    id: newId("chg"),
    usageId: input.usageId,
    userId: input.userId,
    creatorId: input.creatorId,
    actionId: input.actionId,
    status: "PENDING",
    amountMinor,
    capturedMinor: 0,
    refundedMinor: 0,
    currency: assertCurrency(input.currency),
    provider: provider.id,
    providerMode: provider.mode,
    providerRef: null,
    approvalId: input.approvalId,
    idempotencyKey: `chg:${input.usageId}`,
    createdAt: now,
    updatedAt: now,
  });
  return toCharge(result.row);
}

function providerRequest(charge: ChargeRecord, amountMinor: number, step: string, suffix = ""): ProviderRequest {
  return {
    chargeId: charge.id,
    amountMinor,
    currency: charge.currency,
    userId: charge.userId,
    providerRef: charge.providerRef,
    idempotencyKey: `${charge.idempotencyKey}:${step}${suffix}`,
  };
}

function assertSameProvider(charge: ChargeRecord, provider: PaymentProvider): void {
  if (charge.providerMode !== provider.mode || charge.provider !== provider.id) {
    throw new NetworkError("conflict", "charge was created with a different payment provider than the one now configured");
  }
}

export type AuthorizeOutcome = { ok: true; charge: ChargeRecord } | { ok: false; charge: ChargeRecord; reason: string };

export async function authorizeCharge(store: NetworkStore, provider: PaymentProvider, chargeId: string): Promise<AuthorizeOutcome> {
  const charge = await requireCharge(store, chargeId);
  if (charge.status !== "PENDING") throw new NetworkError("invalid_transition", `charge is ${charge.status}, not PENDING`);
  assertSameProvider(charge, provider);

  if (provider.mode === "not_connected") {
    const failed = await moveCharge(store, charge, "FAILED");
    return { ok: false, charge: failed, reason: "provider_not_connected" };
  }
  const result = await provider.authorize(providerRequest(charge, charge.amountMinor, "auth"));
  if (!result.ok) {
    const failed = await moveCharge(store, charge, "FAILED");
    return { ok: false, charge: failed, reason: result.error ?? "authorization_failed" };
  }
  const authorized = await moveCharge(store, charge, "AUTHORIZED", { providerRef: result.providerRef ?? null });
  return { ok: true, charge: authorized };
}

export async function voidCharge(store: NetworkStore, provider: PaymentProvider, chargeId: string, reason: string): Promise<ChargeRecord> {
  const charge = await requireCharge(store, chargeId);
  if (charge.status === "VOIDED") return charge;
  assertSameProvider(charge, provider);
  if (charge.status === "AUTHORIZED") {
    const result = await provider.void(providerRequest(charge, charge.amountMinor, "void"));
    if (!result.ok) {
      throw new NetworkError("provider_not_connected", `provider could not void the authorization: ${result.error ?? "unknown"}`);
    }
  }
  const voided = await moveCharge(store, charge, "VOIDED");
  await writeAudit(store, {
    actor: { id: "system", role: "system" },
    event: "charge.voided",
    entityType: "charge",
    entityId: charge.id,
    detail: { reason, providerMode: charge.providerMode },
  });
  return voided;
}

/** Ledger side of a capture. Provider confirmation has already happened (or is webhook-verified). */
async function applyCapture(tx: NetworkStore, charge: ChargeRecord, input: { providerRef: string | null; feeMinor: number; at: string }): Promise<ChargeRecord> {
  const fee = assertNonNegativeMinor(input.feeMinor, "feeMinor");
  if (fee > charge.amountMinor) throw new NetworkError("validation_failed", "processor fee cannot exceed the charge");
  const captured = await moveCharge(tx, charge, "CAPTURED", {
    capturedMinor: charge.amountMinor,
    providerRef: input.providerRef ?? charge.providerRef,
  });
  const period = periodOf(input.at);
  const scope = { creatorId: charge.creatorId, actionId: charge.actionId };
  await postJournal(tx, {
    key: `capture:${charge.id}`,
    currency: charge.currency,
    mode: charge.providerMode,
    period,
    chargeId: charge.id,
    usageId: charge.usageId,
    createdAt: input.at,
    lines: [
      { account: ACCOUNTS.clearing, amountMinor: charge.amountMinor, kind: "capture", ...scope },
      { account: ACCOUNTS.sales(charge.creatorId, charge.actionId), amountMinor: -charge.amountMinor, kind: "capture", ...scope },
    ],
  });
  if (fee > 0) {
    await postJournal(tx, {
      key: `fee:${charge.id}`,
      currency: charge.currency,
      mode: charge.providerMode,
      period,
      chargeId: charge.id,
      usageId: charge.usageId,
      createdAt: input.at,
      lines: [
        { account: ACCOUNTS.processorFees, amountMinor: fee, kind: "processor_fee", ...scope },
        { account: ACCOUNTS.clearing, amountMinor: -fee, kind: "processor_fee", ...scope },
      ],
    });
  }
  await writeAudit(tx, {
    actor: { id: "system", role: "system" },
    event: "charge.captured",
    entityType: "charge",
    entityId: charge.id,
    detail: { amountMinor: charge.amountMinor, feeMinor: fee, providerMode: charge.providerMode, confirmed: charge.providerMode === "live" },
  });
  return captured;
}

export async function captureCharge(store: NetworkStore, provider: PaymentProvider, chargeId: string): Promise<ChargeRecord> {
  const charge = await requireCharge(store, chargeId);
  if (charge.status === "CAPTURED") return charge;
  if (charge.status !== "AUTHORIZED") throw new NetworkError("invalid_transition", `charge is ${charge.status}, not AUTHORIZED`);
  assertSameProvider(charge, provider);
  const result = await provider.capture(providerRequest(charge, charge.amountMinor, "cap"));
  if (!result.ok) throw new NetworkError("provider_not_connected", `provider capture failed: ${result.error ?? "unknown"}`);
  return store.transaction((tx) =>
    applyCapture(tx, charge, { providerRef: result.providerRef ?? charge.providerRef, feeMinor: result.feeMinor ?? 0, at: new Date().toISOString() }),
  );
}

export type RefundInput = {
  chargeId: string;
  amountMinor: number;
  reason: string;
  /** Same key => same refund. Required: refunds must never double-apply. */
  idempotencyKey: string;
  actorId: string;
};

async function settlementFor(tx: NetworkStore, charge: ChargeRecord, period: string) {
  const rows = await tx.find("settlements", {
    creatorId: charge.creatorId,
    actionId: charge.actionId,
    period,
    currency: charge.currency,
    mode: charge.providerMode,
  });
  return rows[0] ?? null;
}

/**
 * Refund = new ledger entries that reference the original capture. Nothing is edited or deleted.
 * - Sale period not yet settled: the refund nets against that period's sales at settlement time.
 * - Sale period already settled: a clawback journal moves the creator/platform shares (at the settlement's split)
 *   out of creator_payable / platform_revenue.
 */
async function applyRefund(tx: NetworkStore, charge: ChargeRecord, input: RefundInput, providerRef: string | null): Promise<{ charge: ChargeRecord; entries: LedgerEntry[]; posted: boolean }> {
  const amount = assertNonNegativeMinor(input.amountMinor, "refund amount");
  const keyBase = `refund:${input.idempotencyKey}`;
  const prior = await tx.find("ledger", { idempotencyKey: `${keyBase}:0` });
  if (prior[0]) {
    const current = await requireCharge(tx, charge.id);
    const entries = (await tx.find("ledger", { journalId: String(prior[0].journalId) }, { orderBy: "seq" })) as unknown as LedgerEntry[];
    return { charge: current, entries, posted: false };
  }

  const fresh = await requireCharge(tx, charge.id);
  if (fresh.status !== "CAPTURED" && fresh.status !== "PARTIALLY_REFUNDED") {
    throw new NetworkError("invalid_transition", `charge is ${fresh.status}; only captured charges can be refunded`);
  }
  const refundable = fresh.capturedMinor - fresh.refundedMinor;
  if (amount < 1 || amount > refundable) {
    throw new NetworkError("validation_failed", `refund must be between 1 and ${refundable}`);
  }

  const captureEntries = (await tx.find("ledger", { chargeId: fresh.id, kind: "capture" })) as unknown as LedgerEntry[];
  const sale = captureEntries.find((entry) => isSalesAccount(entry.account));
  if (!sale) throw new NetworkError("conflict", "charge has no capture entries in the ledger");

  const refundedTotal = fresh.refundedMinor + amount;
  const next = await moveCharge(tx, fresh, refundedTotal >= fresh.capturedMinor ? "REFUNDED" : "PARTIALLY_REFUNDED", {
    refundedMinor: refundedTotal,
  });
  const scope = { creatorId: fresh.creatorId, actionId: fresh.actionId };
  const settlement = await settlementFor(tx, fresh, sale.period);
  let lines;
  if (!settlement) {
    lines = [
      { account: ACCOUNTS.sales(fresh.creatorId, fresh.actionId), amountMinor: amount, kind: "refund" as const, refEntryId: sale.id, ...scope },
      { account: ACCOUNTS.clearing, amountMinor: -amount, kind: "refund" as const, refEntryId: sale.id, ...scope },
    ];
  } else {
    const policy = await tx.get("splitPolicies", String(settlement.policyId));
    if (!policy) throw new NetworkError("conflict", "settlement references a missing split policy");
    // A settlement that closed with a non-positive net paid the creator nothing, so nothing is clawed back from them.
    const creatorBps = Number(settlement.netMinor) <= 0 ? 0 : Number(policy.creatorBps);
    const shares = splitMinor(amount, [
      { id: "creator", bps: creatorBps },
      { id: "platform", bps: 10_000 - creatorBps },
    ]);
    lines = [
      { account: ACCOUNTS.clearing, amountMinor: -amount, kind: "refund" as const, refEntryId: sale.id, ...scope },
      { account: ACCOUNTS.payable(fresh.creatorId), amountMinor: shares.creator!, kind: "adjustment" as const, refEntryId: sale.id, ...scope },
      { account: ACCOUNTS.platformRevenue, amountMinor: shares.platform!, kind: "adjustment" as const, refEntryId: sale.id, ...scope },
    ];
  }
  const { entries } = await postJournal(tx, {
    key: keyBase,
    currency: fresh.currency,
    mode: fresh.providerMode,
    period: sale.period,
    chargeId: fresh.id,
    usageId: fresh.usageId,
    lines: lines.map((line) => ({ ...line, meta: { reason: input.reason, providerRef } })),
  });
  await writeAudit(tx, {
    actor: { id: input.actorId, role: "operator" },
    event: "charge.refunded",
    entityType: "charge",
    entityId: fresh.id,
    detail: { amountMinor: amount, refundedMinor: refundedTotal, reason: input.reason, clawback: Boolean(settlement) },
  });
  return { charge: next, entries, posted: true };
}

export async function refundCharge(store: NetworkStore, provider: PaymentProvider, input: RefundInput) {
  if (!input.idempotencyKey) throw new NetworkError("bad_request", "refund requires an idempotencyKey");
  const charge = await requireCharge(store, input.chargeId);
  assertSameProvider(charge, provider);
  const replay = await store.find("ledger", { idempotencyKey: `refund:${input.idempotencyKey}:0` });
  if (replay[0]) return store.transaction((tx) => applyRefund(tx, charge, input, null));

  if (charge.status !== "CAPTURED" && charge.status !== "PARTIALLY_REFUNDED") {
    throw new NetworkError("invalid_transition", `charge is ${charge.status}; only captured charges can be refunded`);
  }
  const refundable = charge.capturedMinor - charge.refundedMinor;
  if (!Number.isInteger(input.amountMinor) || input.amountMinor < 1 || input.amountMinor > refundable) {
    throw new NetworkError("validation_failed", `refund must be between 1 and ${refundable}`);
  }
  const result = await provider.refund(providerRequest(charge, input.amountMinor, "refund", `:${input.idempotencyKey}`));
  if (!result.ok) throw new NetworkError("provider_not_connected", `provider refund failed: ${result.error ?? "unknown"}`);
  return store.transaction((tx) => applyRefund(tx, charge, input, result.providerRef ?? null));
}

/** Operator-recorded deduction (e.g. chargeback fee). Becomes part of the period's net at settlement. */
export async function recordDeduction(
  store: NetworkStore,
  input: { creatorId: string; actionId: string; amountMinor: number; currency: string; mode: ProviderMode; period: string; reason: string; key: string; actorId: string },
) {
  const amount = assertNonNegativeMinor(input.amountMinor, "deduction");
  if (amount < 1) throw new NetworkError("validation_failed", "deduction must be positive");
  return store.transaction(async (tx) => {
    const settled = await tx.find("settlements", {
      creatorId: input.creatorId,
      actionId: input.actionId,
      period: input.period,
      currency: input.currency,
      mode: input.mode,
    });
    if (settled[0]) throw new NetworkError("conflict", "period already settled; record an adjustment in the open period instead");
    const posted = await postJournal(tx, {
      key: `deduction:${input.key}`,
      currency: input.currency,
      mode: input.mode,
      period: input.period,
      lines: [
        { account: ACCOUNTS.deductions, amountMinor: amount, kind: "deduction", creatorId: input.creatorId, actionId: input.actionId, meta: { reason: input.reason } },
        { account: ACCOUNTS.clearing, amountMinor: -amount, kind: "deduction", creatorId: input.creatorId, actionId: input.actionId },
      ],
    });
    if (posted.posted) {
      await writeAudit(tx, {
        actor: { id: input.actorId, role: "operator" },
        event: "deduction.recorded",
        entityType: "creator",
        entityId: input.creatorId,
        detail: { amountMinor: amount, reason: input.reason, period: input.period },
      });
    }
    return posted;
  });
}

/* ------------------------------------------------------------------------------------------------
 * Webhooks: signature verification + idempotency. Unsigned or badly signed requests change nothing.
 * ---------------------------------------------------------------------------------------------- */

export function signWebhookBody(rawBody: string, secret: string): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

export function verifyWebhookSignature(rawBody: string, signature: string | null | undefined, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = Buffer.from(signWebhookBody(rawBody, secret), "hex");
  let provided: Buffer;
  try {
    provided = Buffer.from(signature.replace(/^sha256=/, ""), "hex");
  } catch {
    return false;
  }
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export type WebhookResult =
  | { status: "rejected_signature" }
  | { status: "rejected_payload"; reason: string }
  | { status: "duplicate" }
  | { status: "processed"; outcome: string };

type WebhookPayload = {
  id: string;
  type: "charge.captured" | "charge.refunded" | "charge.failed";
  chargeId: string;
  amountMinor?: number;
  feeMinor?: number;
  providerRef?: string;
};

function parseWebhook(rawBody: string): WebhookPayload | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return "invalid_json";
  }
  if (!parsed || typeof parsed !== "object") return "invalid_payload";
  const body = parsed as Record<string, unknown>;
  if (typeof body.id !== "string" || !body.id) return "missing_event_id";
  if (typeof body.chargeId !== "string" || !body.chargeId) return "missing_charge_id";
  if (body.type !== "charge.captured" && body.type !== "charge.refunded" && body.type !== "charge.failed") return "unsupported_event_type";
  return {
    id: body.id,
    type: body.type,
    chargeId: body.chargeId,
    amountMinor: typeof body.amountMinor === "number" ? body.amountMinor : undefined,
    feeMinor: typeof body.feeMinor === "number" ? body.feeMinor : undefined,
    providerRef: typeof body.providerRef === "string" ? body.providerRef : undefined,
  };
}

/**
 * The only path by which provider-side facts (async capture/refund/failure) enter the ledger.
 * Only charges created through a live provider can be affected; a webhook can never upgrade a simulated or
 * not_connected charge into a real one.
 */
export async function processPaymentWebhook(
  store: NetworkStore,
  input: { provider: string; rawBody: string; signature: string | null; secret?: string | null; now?: string },
): Promise<WebhookResult> {
  const secret = input.secret ?? process.env.RIMVIO_PAYMENT_WEBHOOK_SECRET ?? "";
  const payloadHash = createHash("sha256").update(input.rawBody).digest("hex");
  if (!secret || !verifyWebhookSignature(input.rawBody, input.signature, secret)) {
    await writeAudit(store, {
      actor: { id: input.provider, role: "system" },
      event: "webhook.rejected_signature",
      entityType: "webhook",
      entityId: payloadHash.slice(0, 16),
      detail: { provider: input.provider, secretConfigured: Boolean(secret) },
    });
    return { status: "rejected_signature" };
  }
  const payload = parseWebhook(input.rawBody);
  if (typeof payload === "string") return { status: "rejected_payload", reason: payload };
  const at = input.now ?? new Date().toISOString();

  const seen = await store.find("webhookEvents", { provider: input.provider, providerEventId: payload.id });
  if (seen[0]) return { status: "duplicate" };

  return store.transaction(async (tx): Promise<WebhookResult> => {
    const charge = await getCharge(tx, payload.chargeId);
    let outcome: string;
    if (!charge) outcome = "unknown_charge";
    else if (charge.providerMode !== "live") outcome = "ignored_non_live_charge";
    else if (payload.amountMinor !== undefined && payload.type === "charge.captured" && payload.amountMinor !== charge.amountMinor) outcome = "amount_mismatch";
    else if (payload.type === "charge.captured") {
      if (charge.status === "CAPTURED") outcome = "already_captured";
      else if (charge.status === "AUTHORIZED") {
        await applyCapture(tx, charge, { providerRef: payload.providerRef ?? charge.providerRef, feeMinor: payload.feeMinor ?? 0, at });
        outcome = "captured";
      } else outcome = `ignored_status_${charge.status}`;
    } else if (payload.type === "charge.refunded") {
      if (payload.amountMinor === undefined) outcome = "refund_amount_missing";
      else {
        await applyRefund(tx, charge, { chargeId: charge.id, amountMinor: payload.amountMinor, reason: "provider_webhook", idempotencyKey: `wh:${input.provider}:${payload.id}`, actorId: input.provider }, payload.providerRef ?? null);
        outcome = "refunded";
      }
    } else if (charge.status === "AUTHORIZED" || charge.status === "PENDING") {
      await moveCharge(tx, charge, "FAILED");
      outcome = "failed";
    } else outcome = `ignored_status_${charge.status}`;

    const inserted = await tx.insert("webhookEvents", {
      id: newId("whk"),
      provider: input.provider,
      providerEventId: payload.id,
      signatureOk: true,
      payloadHash,
      processed: true,
      outcome,
      at,
    });
    if (!inserted.inserted) throw new DuplicateWebhook();
    return { status: "processed", outcome };
  }).catch((error: unknown) => {
    if (error instanceof DuplicateWebhook) return { status: "duplicate" } as WebhookResult;
    throw error;
  });
}

class DuplicateWebhook extends Error {}
