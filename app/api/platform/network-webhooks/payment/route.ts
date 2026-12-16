import { NextResponse } from "next/server";
import { processPaymentWebhook } from "@/lib/action-platform/action-network/billing";
import { networkStore } from "@/lib/action-platform/action-network/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Provider webhook. No user session: authenticity comes from the HMAC signature over the RAW body
 * (RIMVIO_PAYMENT_WEBHOOK_SECRET). Without a configured secret every call is rejected and audited.
 * Replays are idempotent, and a webhook can only affect charges created through a live provider.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  if (rawBody.length > 200_000) return NextResponse.json({ ok: false, message: "body too large" }, { status: 413 });
  const result = await processPaymentWebhook(networkStore(), {
    provider: request.headers.get("x-rimvio-provider") ?? "unknown",
    rawBody,
    signature: request.headers.get("x-rimvio-signature"),
  });
  const status = result.status === "rejected_signature" ? 401 : 200;
  return NextResponse.json({ ok: status === 200, status: result.status }, { status });
}
