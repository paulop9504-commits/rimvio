"use client";

import type { ReactNode } from "react";

export type Tone = "neutral" | "ok" | "warn" | "bad" | "info" | "mock";

const TONES: Record<Tone, string> = {
  neutral: "bg-white/10 text-zinc-300",
  ok: "bg-emerald-500/15 text-emerald-200",
  warn: "bg-amber-500/15 text-amber-200",
  bad: "bg-red-500/15 text-red-200",
  info: "bg-violet-500/15 text-violet-100",
  mock: "bg-sky-500/15 text-sky-200",
};

/** Security verdicts are policy results, separate from the quality-based trust score. */
export function verdictTone(verdict: string | null): Tone {
  if (verdict === "BLOCKED") return "bad";
  if (verdict === "WARNING" || verdict === "NEEDS_MANUAL_REVIEW") return "warn";
  if (verdict === "SAFE_TO_REVIEW") return "neutral";
  return "neutral";
}

export function Chip({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] ${TONES[tone]}`}>
      {children}
    </span>
  );
}

export function Section({
  title,
  right,
  children,
  muted = false,
}: {
  title: string;
  right?: ReactNode;
  children: ReactNode;
  muted?: boolean;
}) {
  return (
    <section className={`rounded-xl border border-white/10 bg-[#14141a] p-2.5 ${muted ? "opacity-60" : ""}`}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-zinc-200">{title}</p>
        {right}
      </div>
      <div className="space-y-1.5 text-[11px] text-zinc-400">{children}</div>
    </section>
  );
}

export function Shimmer({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-busy="true" aria-label="불러오는 중">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="h-9 animate-pulse rounded-xl bg-white/5" />
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed border-white/10 p-3 text-center text-[11px] text-zinc-500">{children}</p>;
}

export function ErrorLine({ message }: { message: string | null }) {
  if (!message) return null;
  return <p className="rounded-lg bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200">{message}</p>;
}

export function PrimaryButton({
  children,
  onClick,
  disabled,
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className="rounded-full bg-violet-500 px-3 py-1 text-[11px] text-white disabled:opacity-40"
    >
      {children}
    </button>
  );
}

export function GhostButton({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-full bg-white/10 px-3 py-1 text-[11px] text-zinc-200 disabled:opacity-40"
    >
      {children}
    </button>
  );
}

export const FIELD_CLASS =
  "w-full rounded-xl border border-white/10 bg-[#16161c] px-3 py-2 text-xs text-zinc-100 outline-none placeholder:text-zinc-600";
