import { DEFAULT_BILLING_POLICY, approveRun, checkApproval, type BillingPolicy } from "@/lib/action-platform/action-network/attribution";
import { paymentProvider, type PaymentProvider } from "@/lib/action-platform/action-network/billing";
import { NetworkError } from "@/lib/action-platform/action-network/errors";
import { evaluateNetworkAccess, executeNetworkAction } from "@/lib/action-platform/action-network/network-execute";
import { quoteFor } from "@/lib/action-platform/action-network/pricing";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type {
  CompositionNode,
  CompositionRun,
  NetworkListingInfo,
  RunCostLine,
} from "@/lib/action-platform/action-composition/types";
import type { CompositionNetworkGate } from "@/lib/action-platform/action-composition/execute";
import { assertActionPlatformCompatible } from "@/lib/action-platform/os-local/platforms";
import type { ActionManifest } from "@/lib/action-platform/types";

/**
 * Discovery-time view of one Action: capability match is the caller's job; this answers
 * "is it VERIFIED+PUBLISHED, security-clear, license-valid, runnable here, affordable, payable?".
 * Returns null for Actions that are not network supply.
 */
export async function annotateNetworkListing(
  store: NetworkStore,
  manifest: ActionManifest,
  input: { userId: string; budgetMinor?: number | null; provider?: PaymentProvider },
): Promise<NetworkListingInfo | null> {
  const access = await evaluateNetworkAccess(store, { actionId: manifest.id, version: manifest.version, userId: input.userId });
  if (!access.listed) return null;
  if (!access.allowed) {
    return {
      listed: true,
      allowed: false,
      code: access.code,
      reason: access.reason,
      creatorId: access.publication?.creatorId,
      licenseKind: access.license?.kind,
      ...(access.quote
        ? {
            free: access.quote.free,
            priceDisplay: access.quote.display,
            minMinor: access.quote.minMinor,
            maxMinor: access.quote.maxMinor,
            currency: access.quote.currency,
            pricePlanId: access.quote.pricePlanId,
          }
        : {}),
    };
  }
  const base: NetworkListingInfo = {
    listed: true,
    allowed: true,
    creatorId: access.publication.creatorId,
    licenseKind: access.license.kind,
    free: access.quote.free,
    priceDisplay: access.quote.display,
    minMinor: access.quote.minMinor,
    maxMinor: access.quote.maxMinor,
    currency: access.quote.currency,
    pricePlanId: access.quote.pricePlanId,
  };
  const platform = assertActionPlatformCompatible(manifest);
  if (!platform.ok) return { ...base, allowed: false, code: "platform_incompatible", reason: platform.reason };
  if (!access.quote.free) {
    if (input.budgetMinor != null && access.quote.maxMinor > input.budgetMinor) {
      return { ...base, allowed: false, code: "over_budget", reason: `max ${access.quote.display} exceeds the budget` };
    }
    const provider = input.provider ?? paymentProvider();
    if (provider.mode === "not_connected") {
      return { ...base, allowed: false, code: "provider_not_connected", reason: "paid Actions cannot run: no payment provider is connected" };
    }
  }
  return base;
}

export type CompositionGateOptions = {
  store: NetworkStore;
  userId: string;
  policy?: BillingPolicy;
  provider?: PaymentProvider;
  budgetMinor?: number | null;
};

export function createCompositionGate(options: CompositionGateOptions): CompositionNetworkGate {
  const { store, userId } = options;
  return {
    async preflight({ run, nodes, manifests }) {
      const costs: RunCostLine[] = [];
      const blocked: Array<{ nodeId: string; actionId: string; code: string; reason: string }> = [];
      const awaiting: NonNullable<CompositionRun["network"]>["awaiting"] = [];
      const done = new Set(run.stepResults.filter((row) => row.ok).map((row) => row.nodeId));
      for (const node of nodes) {
        if (done.has(node.id)) continue;
        const manifest = manifests.find((row) => row.id === node.actionId);
        if (!manifest) continue;
        const access = await evaluateNetworkAccess(store, { actionId: manifest.id, version: manifest.version, userId });
        if (!access.listed) continue;
        if (!access.allowed) {
          blocked.push({ nodeId: node.id, actionId: node.actionId, code: access.code, reason: access.reason });
          continue;
        }
        const quote = access.quote;
        costs.push({
          nodeId: node.id,
          actionId: node.actionId,
          version: manifest.version,
          free: quote.free,
          display: quote.display,
          minMinor: quote.minMinor,
          maxMinor: quote.maxMinor,
          amountMinor: quote.amountMinor,
          currency: quote.currency,
          pricePlanId: quote.pricePlanId,
          licenseKind: access.license.kind,
        });
        if (quote.free) continue;
        const provider = options.provider ?? paymentProvider();
        if (provider.mode === "not_connected") {
          blocked.push({ nodeId: node.id, actionId: node.actionId, code: "provider_not_connected", reason: "no payment provider is connected" });
          continue;
        }
        if (options.budgetMinor != null && quote.maxMinor > options.budgetMinor) {
          blocked.push({ nodeId: node.id, actionId: node.actionId, code: "over_budget", reason: `${quote.display} exceeds the budget` });
          continue;
        }
        const check = await checkApproval(store, {
          approvalId: run.network?.approvals?.[node.id],
          userId,
          actionId: manifest.id,
          version: manifest.version,
          quote,
          planId: run.id,
          nodeId: node.id,
        });
        if (!check.ok) awaiting.push({ nodeId: node.id, actionId: node.actionId, reason: check.reason, display: quote.display, pricePlanId: quote.pricePlanId });
      }
      return { costs, blocked, awaiting };
    },

    async run({ manifest, input, options: execOptions, run, node }) {
      const result = await executeNetworkAction({
        store,
        userId,
        manifest,
        input,
        planId: run.id,
        nodeId: node.id,
        approvalId: run.network?.approvals?.[node.id] ?? null,
        execOptions,
        policy: options.policy ?? DEFAULT_BILLING_POLICY,
        provider: options.provider,
      });
      if (result.outcome === "blocked") return { kind: "blocked", code: result.code, reason: result.reason };
      if (result.outcome === "needs_approval") {
        return {
          kind: "needs_approval",
          reason: result.reason,
          display: result.quote.display,
          pricePlanId: result.quote.pricePlanId,
        };
      }
      if (result.outcome === "passthrough") return { kind: "record", record: result.execution };
      if (!result.execution) return { kind: "blocked", code: "execution_record_missing", reason: "settled usage has no readable execution record" };
      return {
        kind: "record",
        record: result.execution,
        usage: {
          usageId: result.usage.id,
          billable: result.usage.billable,
          amountMinor: result.usage.amountMinor,
          currency: result.usage.currency,
          chargeStatus: result.charge?.status ?? null,
          providerMode: result.charge?.providerMode ?? null,
          replayed: result.outcome === "replayed",
        },
      };
    },
  };
}

/**
 * Called when the USER approves a run that was waiting on paid-cost approval. An approval is only created for the
 * price plan the user was shown (`awaiting[].pricePlanId`, optionally pinned by `expectedPricePlans`). If any price moved
 * in the meantime nothing is approved: the stored display is refreshed to the current price and the caller gets a
 * conflict, so the next click approves what is actually on screen.
 */
export async function approveCompositionCosts(
  store: NetworkStore,
  input: { userId: string; run: CompositionRun; expectedPricePlans?: Record<string, string | null> },
): Promise<CompositionRun> {
  const network = input.run.network;
  if (!network || network.awaiting.length === 0) return input.run;

  const moved: string[] = [];
  const quotes = new Map<string, Awaited<ReturnType<typeof quoteFor>>>();
  for (const item of network.awaiting) {
    const quote = await quoteFor(store, { actionId: item.actionId });
    quotes.set(item.nodeId, quote);
    const pinned = input.expectedPricePlans ? input.expectedPricePlans[item.nodeId] !== item.pricePlanId : false;
    if (quote.pricePlanId !== item.pricePlanId || pinned) moved.push(item.actionId);
  }
  if (moved.length) {
    for (const item of network.awaiting) {
      const quote = quotes.get(item.nodeId)!;
      item.display = quote.display;
      item.pricePlanId = quote.pricePlanId;
      const line = network.costs.find((row) => row.nodeId === item.nodeId);
      if (line) Object.assign(line, { display: quote.display, minMinor: quote.minMinor, maxMinor: quote.maxMinor, amountMinor: quote.amountMinor, pricePlanId: quote.pricePlanId });
    }
    throw new NetworkError("conflict", `price changed for ${moved.join(", ")} since it was shown; review the new price and approve again`);
  }

  for (const item of network.awaiting) {
    const costLine = network.costs.find((row) => row.nodeId === item.nodeId);
    const { approval } = await approveRun(store, { userId: input.userId, roles: ["user"] }, {
      actionId: item.actionId,
      version: costLine?.version,
      planId: input.run.id,
      nodeId: item.nodeId,
    });
    network.approvals[item.nodeId] = approval.id;
  }
  network.awaiting = [];
  return input.run;
}
/** Cost preview for a plan without running anything (UI "estimated cost" line). */
export async function estimateRunCost(
  store: NetworkStore,
  input: { userId: string; nodes: CompositionNode[]; manifests: ActionManifest[] },
): Promise<RunCostLine[]> {
  const gate = createCompositionGate({ store, userId: input.userId });
  const fake = { id: "estimate", stepResults: [], network: undefined } as unknown as CompositionRun;
  return (await gate.preflight({ run: fake, nodes: input.nodes, manifests: input.manifests })).costs;
}
