import { hasRole, requireRole } from "@/lib/action-platform/action-network/actor";
import { approveRun, listUsage } from "@/lib/action-platform/action-network/attribution";
import { paymentProvider } from "@/lib/action-platform/action-network/billing";
import {
  CREATOR_TERMS_HASH,
  CREATOR_TERMS_TEXT,
  CREATOR_TERMS_VERSION,
  getCreator,
  getCreatorForUser,
  publicCreatorProfile,
  registerCreator,
  updateCreatorProfile,
} from "@/lib/action-platform/action-network/creator";
import { creatorDashboard } from "@/lib/action-platform/action-network/dashboard";
import { addDisputeNote, fileDispute, listDisputes, resolveDispute } from "@/lib/action-platform/action-network/disputes";
import { NetworkError, isNetworkError } from "@/lib/action-platform/action-network/errors";
import { acceptLicense, defineLicense, getLicense } from "@/lib/action-platform/action-network/licensing";
import { evaluateNetworkAccess } from "@/lib/action-platform/action-network/network-execute";
import {
  approvePayout,
  listPayouts,
  markPayoutProcessing,
  payoutEligibility,
  payoutStatement,
  placePayoutOnHold,
  recordPayoutResult,
  releasePayoutHold,
  requestPayout,
} from "@/lib/action-platform/action-network/payout";
import { listPricePlans, quoteFor, setPrice } from "@/lib/action-platform/action-network/pricing";
import {
  changePublicationStanding,
  compareSemver,
  getPublication,
  listPublications,
  publishPublication,
  reviewPublication,
  submitPublication,
  validatePublication,
  verifyPublication,
} from "@/lib/action-platform/action-network/publishing";
import { creatorBalances, listSettlements, setSplitPolicy, settleScope } from "@/lib/action-platform/action-network/revenue";
import type { NetworkStore } from "@/lib/action-platform/action-network/store";
import type { NetworkActor, ProviderMode, PublicationRecord } from "@/lib/action-platform/action-network/types";
import { loadGovernanceRecord } from "@/lib/action-platform/action-trust";

export type ApiResult = { status: number; body: Record<string, unknown> };

export type ApiRequest = {
  method: string;
  /** Path segments after /api/platform/network/ */
  path: string[];
  query: URLSearchParams;
  body: Record<string, unknown>;
  actor: NetworkActor;
  store: NetworkStore;
};

const ok = (body: Record<string, unknown>, status = 200): ApiResult => ({ status, body: { ok: true, ...body } });

function str(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== "string" || !value.trim()) throw new NetworkError("bad_request", `${key} is required`);
  return value.trim();
}

function num(body: Record<string, unknown>, key: string, optional = false): number | undefined {
  const value = body[key];
  if (value === undefined || value === null) {
    if (optional) return undefined;
    throw new NetworkError("bad_request", `${key} is required`);
  }
  if (typeof value !== "number" || !Number.isFinite(value)) throw new NetworkError("bad_request", `${key} must be a number`);
  return value;
}

/** Honest provider status. `live` is never reported unless a live provider object is actually installed. */
export function providerStatus() {
  const provider = paymentProvider();
  const label =
    provider.mode === "live"
      ? "결제 제공자 연결됨"
      : provider.mode === "simulated"
        ? "시뮬레이션 결제 — 실제 금액이 이동하지 않습니다"
        : "결제 제공자 미연결 — 유료 실행과 지급은 불가능합니다";
  return { mode: provider.mode, id: provider.id, label, realMoney: provider.mode === "live" };
}

function manifestSummary(pub: PublicationRecord) {
  const m = pub.manifest as Record<string, unknown>;
  const permissions = Array.isArray(m.permissions) ? (m.permissions as Array<Record<string, unknown>>) : [];
  return {
    name: m.name,
    description: m.description,
    category: m.category,
    tags: m.tags,
    inputSchema: m.inputSchema,
    outputSchema: m.outputSchema,
    permissions: permissions.map((row) => ({ label: row.label, scope: row.scope, risk: row.risk, destructive: row.destructive })),
    runtime: m.runtimeRequirements,
    verification: m.verification,
  };
}

async function listingFor(store: NetworkStore, actor: NetworkActor, actionId: string, detail: boolean) {
  const pubs = await listPublications(store, { actionId });
  const live = pubs.filter((row) => row.state === "PUBLISHED").sort((a, b) => compareSemver(b.version, a.version));
  const latest = live[0];
  if (!latest) return null;
  const creator = await getCreator(store, latest.creatorId);
  const license = await getLicense(store, actionId, latest.version);
  const governance = await loadGovernanceRecord(actionId, latest.version);
  const access = await evaluateNetworkAccess(store, { actionId, version: latest.version, userId: actor.userId });
  const quote = await quoteFor(store, { actionId }).catch(() => null);
  const consent = license
    ? (await store.find("licenseConsents", { licenseId: license.id, userId: actor.userId })).length > 0
    : false;
  return {
    actionId,
    version: latest.version,
    publicationId: latest.id,
    publishedAt: latest.publishedAt,
    creator: creator ? publicCreatorProfile(creator) : null,
    summary: manifestSummary(latest),
    license: license
      ? {
          id: license.id,
          kind: license.kind,
          commercialUse: license.commercialUse,
          redistribution: license.redistribution,
          modification: license.modification,
          scope: license.scope,
          validUntil: license.validUntil,
          termsHash: license.termsHash,
          ...(detail ? { termsText: license.termsText } : {}),
          accepted: consent,
        }
      : null,
    price: quote
      ? { free: quote.free, display: quote.display, currency: quote.currency, minMinor: quote.minMinor, maxMinor: quote.maxMinor, unitAmountMinor: quote.unitAmountMinor, unit: quote.unit, pricePlanId: quote.pricePlanId }
      : null,
    trust: governance?.trust
      ? { score: governance.trust.score, note: "품질 지표이며 안전 인증이 아닙니다.", safetyCertificate: false as const, sampleSize: governance.analytics.sampleSize }
      : null,
    security: { verdict: governance?.security?.verdict ?? null, governanceState: governance?.state ?? null },
    verification: { verified: latest.verification?.verified ?? false, executionId: latest.verification?.executionId ?? null },
    versions: live.map((row) => ({ version: row.version, publishedAt: row.publishedAt, state: row.state })),
    access: access.listed ? (access.allowed ? { allowed: true } : { allowed: false, code: access.code, reason: access.reason }) : { allowed: false, code: "not_listed", reason: "not on the network" },
    provider: providerStatus(),
    ...(detail ? { priceHistory: (await listPricePlans(store, actionId)).map((p) => ({ version: p.priceVersion, amountMinor: p.amountMinor, effectiveFrom: p.effectiveFrom })) } : {}),
  };
}

function route(request: ApiRequest): string {
  return `${request.method.toUpperCase()} ${request.path.map((part, index) => (index === 1 || index === 3 ? ":id" : part)).join("/")}`;
}

/**
 * Single dispatch table for the whole Phase 14 HTTP surface. Pure over (store, actor, request) so it is tested
 * without a server. The Next route only authenticates, parses and calls this.
 */
export async function handleNetworkRequest(request: ApiRequest): Promise<ApiResult> {
  const { store, actor, body, query } = request;
  const [head, id, action] = request.path;
  const method = request.method.toUpperCase();
  try {
    switch (head) {
      case "me": {
        const creator = await getCreatorForUser(store, actor.userId);
        return ok({
          userId: actor.userId,
          roles: actor.roles,
          creator,
          provider: providerStatus(),
          creatorTerms: { version: CREATOR_TERMS_VERSION, hash: CREATOR_TERMS_HASH, text: CREATOR_TERMS_TEXT },
        });
      }
      case "creators": {
        if (method === "POST") {
          if (body.acceptTerms !== true) throw new NetworkError("validation_failed", "creator terms must be accepted");
          const creator = await registerCreator(store, actor, {
            kind: str(body, "kind") as never,
            displayName: str(body, "displayName"),
            bio: typeof body.bio === "string" ? body.bio : undefined,
            links: Array.isArray(body.links) ? (body.links as string[]) : undefined,
            acceptedTermsVersion: CREATOR_TERMS_VERSION,
            acceptedTermsHash: CREATOR_TERMS_HASH,
            taxCountry: typeof body.taxCountry === "string" ? body.taxCountry : null,
          });
          return ok({ creator }, 201);
        }
        if (method === "PATCH") return ok({ creator: await updateCreatorProfile(store, actor, body as never) });
        break;
      }
      case "listings": {
        if (method !== "GET") break;
        if (id) {
          const listing = await listingFor(store, actor, id, true);
          if (!listing) throw new NetworkError("not_found", "no published Action with that id");
          return ok({ listing });
        }
        const all = await listPublications(store, { state: "PUBLISHED" });
        const ids = [...new Set(all.map((row) => row.actionId))];
        const listings = (await Promise.all(ids.map((actionId) => listingFor(store, actor, actionId, false)))).filter(Boolean);
        const q = (query.get("q") ?? "").toLowerCase().trim();
        const filtered = q
          ? listings.filter((row) => JSON.stringify([row!.actionId, row!.summary.name, row!.summary.tags, row!.creator?.displayName]).toLowerCase().includes(q))
          : listings;
        return ok({ listings: filtered, provider: providerStatus() });
      }
      case "publications": {
        if (method === "GET" && !id) {
          const creator = await getCreatorForUser(store, actor.userId);
          const operator = hasRole(actor, "reviewer") || hasRole(actor, "operator");
          const rows = operator ? await listPublications(store, {}) : creator ? await listPublications(store, { creatorId: creator.id }) : [];
          return ok({ publications: rows.map((row) => ({ ...row, manifest: undefined, summary: manifestSummary(row) })) });
        }
        if (method === "POST" && !id) {
          let manifest: unknown = body.manifest;
          if (manifest === undefined && typeof body.projectId === "string") {
            // Studio flow: the project's action.json is the submission. Studio projects have no owner field yet,
            // so the authenticated creator becomes the stamped owner of whatever they submit.
            const { listProjectFiles } = await import("@/lib/action-platform/studio");
            const file = (await listProjectFiles(body.projectId)).find((row) => row.path === "action.json");
            if (!file) throw new NetworkError("validation_failed", "이 프로젝트에 action.json이 없습니다.");
            try {
              manifest = JSON.parse(file.contents);
            } catch {
              throw new NetworkError("validation_failed", "action.json을 해석할 수 없습니다.");
            }
          }
          const publication = await submitPublication(store, actor, { manifest });
          return ok({ publication: { ...publication, manifest: undefined } }, 201);
        }
        if (method === "GET" && id) {
          const publication = await getPublication(store, id);
          if (!publication) throw new NetworkError("not_found", "publication not found");
          const creator = await getCreatorForUser(store, actor.userId);
          const privileged = hasRole(actor, "reviewer") || hasRole(actor, "operator");
          if (!privileged && creator?.id !== publication.creatorId) throw new NetworkError("forbidden", "not your publication");
          return ok({ publication });
        }
        if (method === "POST" && id && action) {
          let publication: PublicationRecord;
          if (action === "validate") publication = await validatePublication(store, actor, id);
          else if (action === "verify") publication = await verifyPublication(store, actor, id);
          else if (action === "publish") publication = await publishPublication(store, actor, id);
          else if (action === "review") publication = await reviewPublication(store, actor, id, { decision: str(body, "decision") as "approve" | "reject", note: str(body, "note") });
          else if (action === "standing") publication = await changePublicationStanding(store, actor, id, str(body, "next") as never, str(body, "reason"));
          else throw new NetworkError("not_found", "unknown publication action");
          return ok({ publication: { ...publication, manifest: undefined } });
        }
        break;
      }
      case "licenses": {
        if (method === "POST" && !id) {
          const license = await defineLicense(store, actor, body as never);
          return ok({ license }, 201);
        }
        if (method === "POST" && id && action === "accept") return ok({ consent: await acceptLicense(store, actor, id) }, 201);
        break;
      }
      case "prices": {
        if (method === "POST") return ok({ price: await setPrice(store, actor, body as never) }, 201);
        break;
      }
      case "quote": {
        if (method === "POST") {
          const actionId = str(body, "actionId");
          const access = await evaluateNetworkAccess(store, { actionId, version: typeof body.version === "string" ? body.version : null, userId: actor.userId, quantity: num(body, "quantity", true) });
          if (!access.listed) throw new NetworkError("not_found", "not on the network");
          return ok({ allowed: access.allowed, code: access.allowed ? null : access.code, reason: access.allowed ? null : access.reason, quote: access.quote, provider: providerStatus() });
        }
        break;
      }
      case "approvals": {
        if (method === "POST") {
          const result = await approveRun(store, actor, {
            actionId: str(body, "actionId"),
            version: typeof body.version === "string" ? body.version : undefined,
            quantity: num(body, "quantity", true),
            planId: typeof body.planId === "string" ? body.planId : null,
            nodeId: typeof body.nodeId === "string" ? body.nodeId : null,
          });
          return ok({ approval: result.approval, quote: result.quote }, 201);
        }
        break;
      }
      case "usage": {
        if (method === "GET") {
          const rows = await listUsage(store, { userId: actor.userId });
          return ok({ usage: rows.slice(-200).reverse() });
        }
        break;
      }
      case "dashboard": {
        if (method === "GET") {
          const board = await creatorDashboard(store, actor, { days: query.get("days") ? Number(query.get("days")) : undefined });
          const creator = await getCreatorForUser(store, actor.userId);
          const balances = creator ? await creatorBalances(store, { creatorId: creator.id, currency: query.get("currency") ?? "KRW" }) : null;
          const settlements = creator ? await listSettlements(store, { creatorId: creator.id }) : [];
          return ok({ dashboard: board, balances, settlements, provider: providerStatus() });
        }
        break;
      }
      case "disputes": {
        if (method === "GET") return ok({ disputes: await listDisputes(store, actor) });
        if (method === "POST" && !id) return ok({ dispute: await fileDispute(store, actor, body as never) }, 201);
        if (method === "POST" && id && action === "note") return ok({ dispute: await addDisputeNote(store, actor, id, str(body, "note")) });
        if (method === "POST" && id && action === "resolve") return ok({ dispute: await resolveDispute(store, actor, id, body as never) });
        break;
      }
      case "payouts": {
        if (method === "GET" && !id) {
          const creator = await getCreatorForUser(store, actor.userId);
          const currency = query.get("currency") ?? "KRW";
          const mode = (query.get("mode") ?? "simulated") as ProviderMode;
          const eligibility = creator ? await payoutEligibility(store, { creatorId: creator.id, currency, mode }) : null;
          return ok({ payouts: await listPayouts(store, actor), eligibility, provider: providerStatus() });
        }
        if (method === "POST" && !id) {
          const payout = await requestPayout(store, actor, {
            currency: str(body, "currency"),
            mode: str(body, "mode") as ProviderMode,
            amountMinor: num(body, "amountMinor", true),
            idempotencyKey: str(body, "idempotencyKey"),
          });
          return ok({ payout }, 201);
        }
        if (method === "GET" && id && action === "statement") return ok({ statement: await payoutStatement(store, actor, id) });
        if (method === "POST" && id && action === "approve") return ok({ payout: await approvePayout(store, actor, id) });
        if (method === "POST" && id && action === "hold") return ok({ payout: await placePayoutOnHold(store, actor, id, str(body, "reason")) });
        if (method === "POST" && id && action === "release") return ok({ payout: await releasePayoutHold(store, actor, id) });
        if (method === "POST" && id && action === "processing") return ok({ payout: await markPayoutProcessing(store, actor, id) });
        if (method === "POST" && id && action === "result") {
          const outcome = str(body, "outcome");
          const result = outcome === "paid" ? ({ outcome: "paid", providerRef: str(body, "providerRef") } as const) : ({ outcome: "failed", failureReason: str(body, "failureReason") } as const);
          return ok({ payout: await recordPayoutResult(store, actor, id, result) });
        }
        break;
      }
      case "splits": {
        requireRole(actor, "operator");
        if (method === "POST") return ok({ policy: await setSplitPolicy(store, actor, body as never) }, 201);
        if (method === "GET") return ok({ policies: await store.find("splitPolicies", {}, { orderBy: "effectiveFrom", desc: true }) });
        break;
      }
      case "settlements": {
        if (method === "POST") return ok(await settleScope(store, actor, body as never) as unknown as Record<string, unknown>);
        break;
      }
      default:
        break;
    }
    throw new NetworkError("not_found", `no such endpoint: ${route(request)}`);
  } catch (error) {
    if (isNetworkError(error)) {
      return { status: error.status, body: { ok: false, code: error.code, message: error.message, ...(error.detail ? { detail: error.detail } : {}) } };
    }
    const message = error instanceof Error ? error.message : "unexpected error";
    if (/no split policy|period .* still open/i.test(message)) return { status: 409, body: { ok: false, code: "conflict", message } };
    console.error("[network-api] unexpected error", route(request), message);
    return { status: 500, body: { ok: false, code: "internal", message: "internal error" } };
  }
}
