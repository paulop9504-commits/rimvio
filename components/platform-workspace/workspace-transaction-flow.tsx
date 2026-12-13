"use client";

import { useEffect, useState } from "react";
import { Check, Lock } from "lucide-react";
import type { ContextWorkspaceNode } from "@/lib/context-workspace";
import {
  readWorkspaceTransactionDraft,
  writeWorkspaceTransactionDraft,
  WORKSPACE_TRANSACTION_STEPS,
  type WorkspaceTransactionDraft,
  type WorkspaceTransactionStep,
} from "@/lib/platform-workspace";
import { copy } from "@/lib/copy/human-ko";
import { cn } from "@/lib/utils";

export type WorkspaceTransactionFlowProps = {
  readonly contextEventId: string;
  readonly node: ContextWorkspaceNode;
  readonly totalLabel: string | null;
  readonly onExit: () => void;
  readonly onPrepare?: () => void;
  readonly onComplete?: () => void;
  readonly className?: string;
};

const STEP_LABELS: Record<WorkspaceTransactionStep, string> = {
  room: copy.globe.platformWorkspaceTxStepRoom,
  guest: copy.globe.platformWorkspaceTxStepGuest,
  payment: copy.globe.platformWorkspaceTxStepPayment,
  complete: copy.globe.platformWorkspaceTxStepComplete,
};

function stepIndex(step: WorkspaceTransactionStep): number {
  return WORKSPACE_TRANSACTION_STEPS.indexOf(step);
}

export function WorkspaceTransactionFlow({
  contextEventId,
  node,
  totalLabel,
  onExit,
  onPrepare,
  onComplete,
  className,
}: WorkspaceTransactionFlowProps) {
  const [draft, setDraft] = useState<WorkspaceTransactionDraft>(() =>
    readWorkspaceTransactionDraft(contextEventId),
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    writeWorkspaceTransactionDraft(contextEventId, draft);
  }, [contextEventId, draft]);

  const currentIdx = stepIndex(draft.step);

  const patchDraft = (partial: Partial<WorkspaceTransactionDraft>) => {
    setDraft((prev) => ({ ...prev, ...partial }));
  };

  const goStep = (step: WorkspaceTransactionStep) => {
    patchDraft({ step });
  };

  const runPay = async () => {
    setBusy(true);
    onPrepare?.();
    await new Promise((r) => setTimeout(r, 400));
    setBusy(false);
    setConfirmOpen(false);
    patchDraft({ step: "complete" });
    onComplete?.();
  };

  const onPrimary = () => {
    if (draft.step === "room") {
      goStep("guest");
      return;
    }
    if (draft.step === "guest") {
      goStep("payment");
      return;
    }
    setConfirmOpen(true);
  };

  return (
    <div
      className={cn(
        "absolute inset-x-0 bottom-0 top-[42%] z-[20] flex flex-col rounded-t-[20px] bg-[#f7f8fa] shadow-[0_-8px_32px_rgba(25,31,40,0.12)]",
        className,
      )}
      data-workspace-transaction-flow
    >
      <header className="shrink-0 border-b border-black/[0.06] bg-white px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-[14px] font-bold text-[#191f28]">
              {node.title}
            </p>
            <p className="mt-0.5 text-[12px] text-[#8b95a1]">
              {copy.globe.platformWorkspaceTxStickyHint}
            </p>
          </div>
          {totalLabel ? (
            <p className="shrink-0 text-[15px] font-bold tabular-nums text-[#191f28]">
              {totalLabel}
            </p>
          ) : null}
        </div>

        <ol className="mt-3 flex items-center gap-1 overflow-x-auto">
          {WORKSPACE_TRANSACTION_STEPS.map((step, idx) => {
            const done = idx < currentIdx || draft.step === "complete";
            const active = idx === currentIdx && draft.step !== "complete";
            return (
              <li
                key={step}
                className="flex shrink-0 items-center gap-1"
              >
                <span
                  className={cn(
                    "flex size-6 items-center justify-center rounded-full text-[11px] font-bold",
                    done
                      ? "bg-[#1b7f3a] text-white"
                      : active
                        ? "bg-[#3182f6] text-white"
                        : "bg-[#e5e8eb] text-[#8b95a1]",
                  )}
                >
                  {done ? <Check className="size-3.5" /> : idx + 1}
                </span>
                <span
                  className={cn(
                    "pr-2 text-[11px] font-semibold",
                    done
                      ? "text-[#1b7f3a]"
                      : active
                        ? "text-[#3182f6]"
                        : "text-[#8b95a1]",
                  )}
                >
                  {STEP_LABELS[step]}
                </span>
                {idx < WORKSPACE_TRANSACTION_STEPS.length - 1 ? (
                  <span className="mr-1 h-px w-4 bg-[#d1d6db]" aria-hidden />
                ) : null}
              </li>
            );
          })}
        </ol>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 flex-1 overflow-y-auto p-4 rimvio-scroll-touch">
          {draft.step === "guest" || draft.step === "payment" ? (
            <div className="mx-auto max-w-lg space-y-5">
              <section className="rounded-xl bg-white p-4 ring-1 ring-black/[0.06]">
                <h3 className="mb-3 text-[13px] font-bold text-[#191f28]">
                  {copy.globe.platformWorkspaceGuestInfo}
                </h3>
                <div className="space-y-3">
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-[#8b95a1]">
                      {copy.globe.platformWorkspaceGuestName}
                    </span>
                    <input
                      className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-[14px]"
                      value={draft.guestName}
                      onChange={(e) =>
                        patchDraft({ guestName: e.target.value })
                      }
                      placeholder="Hong Gil Dong"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-[#8b95a1]">
                      {copy.globe.platformWorkspaceGuestEmail}
                    </span>
                    <input
                      type="email"
                      className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-[14px]"
                      value={draft.guestEmail}
                      onChange={(e) =>
                        patchDraft({ guestEmail: e.target.value })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-[#8b95a1]">
                      {copy.globe.platformWorkspaceGuestPhone}
                    </span>
                    <input
                      className="w-full rounded-lg border border-black/[0.08] px-3 py-2 text-[14px]"
                      value={draft.guestPhone}
                      onChange={(e) =>
                        patchDraft({ guestPhone: e.target.value })
                      }
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[11px] text-[#8b95a1]">
                      {copy.globe.platformWorkspaceGuestRequest}
                    </span>
                    <textarea
                      className="min-h-[80px] w-full rounded-lg border border-black/[0.08] px-3 py-2 text-[14px]"
                      value={draft.requestNote}
                      onChange={(e) =>
                        patchDraft({ requestNote: e.target.value })
                      }
                    />
                  </label>
                </div>
              </section>

              {draft.step === "payment" ? (
                <section className="rounded-xl bg-white p-4 ring-1 ring-black/[0.06]">
                  <h3 className="mb-3 text-[13px] font-bold text-[#191f28]">
                    {copy.globe.platformWorkspacePaymentMethod}
                  </h3>
                  <div className="space-y-2">
                    {(
                      [
                        ["card", copy.globe.platformWorkspacePayCard],
                        ["paypal", copy.globe.platformWorkspacePayPaypal],
                        ["apple_pay", copy.globe.platformWorkspacePayApple],
                      ] as const
                    ).map(([id, label]) => (
                      <label
                        key={id}
                        className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 hover:bg-[#f7f8fa]"
                      >
                        <input
                          type="radio"
                          name="payment"
                          checked={draft.paymentMethod === id}
                          onChange={() => patchDraft({ paymentMethod: id })}
                        />
                        <span className="text-[13px] text-[#191f28]">{label}</span>
                      </label>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          ) : draft.step === "complete" ? (
            <div className="mx-auto max-w-md rounded-xl bg-white p-6 text-center ring-1 ring-black/[0.06]">
              <div className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-[#e8f9ee] text-[#1b7f3a]">
                <Check className="size-6" />
              </div>
              <h3 className="text-[16px] font-bold text-[#191f28]">
                {copy.globe.platformWorkspaceTxCompleteTitle}
              </h3>
              <p className="mt-2 text-[13px] leading-relaxed text-[#4e5968]">
                {copy.globe.platformWorkspaceTxCompleteBody(node.title)}
              </p>
              <button
                type="button"
                className="mt-4 rounded-xl bg-[#191f28] px-4 py-2.5 text-[13px] font-bold text-white"
                onClick={onExit}
              >
                {copy.globe.platformWorkspaceTxBackToWorkspace}
              </button>
            </div>
          ) : (
            <div className="mx-auto max-w-md text-center text-[13px] text-[#8b95a1]">
              {copy.globe.platformWorkspaceTxRoomConfirmed}
            </div>
          )}
        </div>

        {draft.step !== "complete" ? (
          <aside className="hidden w-[280px] shrink-0 border-l border-black/[0.06] bg-white p-4 lg:flex lg:flex-col">
            <p className="text-[11px] font-semibold text-[#8b95a1]">
              {copy.globe.platformWorkspaceFinalPayLabel}
            </p>
            <p className="mt-1 text-[22px] font-bold tabular-nums text-[#191f28]">
              {totalLabel ?? "—"}
            </p>
            <button
              type="button"
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-[#191f28] py-3 text-[14px] font-bold text-white disabled:opacity-40"
              disabled={busy}
              onClick={onPrimary}
            >
              <Lock className="size-4" />
              {totalLabel
                ? copy.globe.platformWorkspacePayCta(totalLabel)
                : copy.globe.platformWorkspaceGoToPayment}
            </button>
            <ul className="mt-4 space-y-1 text-[11px] text-[#8b95a1]">
              <li>{copy.globe.platformWorkspaceTrustBooking}</li>
              <li>{copy.globe.platformWorkspaceTrustSecure}</li>
            </ul>
          </aside>
        ) : null}
      </div>

      {draft.step !== "complete" ? (
        <div className="shrink-0 border-t border-black/[0.06] bg-white p-3 lg:hidden">
          <button
            type="button"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#191f28] py-3 text-[14px] font-bold text-white disabled:opacity-40"
            disabled={busy}
            onClick={onPrimary}
          >
            <Lock className="size-4" />
            {totalLabel
              ? copy.globe.platformWorkspacePayCta(totalLabel)
              : copy.globe.platformWorkspaceGoToPayment}
          </button>
        </div>
      ) : null}

      {confirmOpen ? (
        <div className="absolute inset-0 z-[30] flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-[15px] font-bold text-[#191f28]">
              {copy.globe.platformWorkspaceConfirmTitle}
            </h3>
            <p className="mt-2 text-[13px] text-[#4e5968]">{node.title}</p>
            <p className="mt-3 text-[18px] font-bold tabular-nums text-[#191f28]">
              {totalLabel}
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className="flex-1 rounded-xl bg-[#f2f4f6] py-2.5 text-[13px] font-semibold"
                onClick={() => setConfirmOpen(false)}
              >
                {copy.globe.platformWorkspaceConfirmCancel}
              </button>
              <button
                type="button"
                className="flex-1 rounded-xl bg-[#191f28] py-2.5 text-[13px] font-bold text-white disabled:opacity-50"
                disabled={busy}
                onClick={() => void runPay()}
              >
                {busy
                  ? copy.globe.platformWorkspaceConfirmPaying
                  : copy.globe.platformWorkspaceConfirmPay(totalLabel ?? "")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
