"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { CREATOR_HUB_LINKS } from "@/lib/hub-bridge/creator-hub-links";
import { resolveHubPublicOrigin } from "@/lib/hub-bridge/hub-origin";
import { copy } from "@/lib/copy/human-ko";

/** rimvio.com/hub — Creator Hub(도메인 학습·시험·게시) 진입. Experience OS는 /hub/create. */
export function HubCreatorIngressPage() {
  const origin = resolveHubPublicOrigin();

  return (
    <div className="mx-auto max-w-lg px-6 py-12 text-zinc-100">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
        {copy.hubCreator.ingressEyebrow}
      </p>
      <h1 className="mt-3 text-[26px] font-semibold tracking-tight text-zinc-50">
        {copy.hubCreator.ingressTitle}
      </h1>
      <p className="mt-2 text-[15px] leading-relaxed text-zinc-400">{copy.hubCreator.ingressLead}</p>
      <p className="mt-1 font-mono text-[11px] text-zinc-600">{origin}</p>

      <Link
        href="/hub/creator"
        className="mt-8 flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-100 py-3.5 text-[15px] font-semibold text-zinc-950 transition hover:bg-white"
      >
        {copy.hubCreator.openCreator}
        <ArrowUpRight className="size-4" aria-hidden />
      </Link>

      <ul className="mt-6 space-y-1">
        {CREATOR_HUB_LINKS.map((item) => (
          <li key={item.id}>
            <Link
              href={item.embedHref}
              className="flex items-center justify-between rounded-xl px-3 py-2.5 text-[14px] text-zinc-300 transition hover:bg-white/[0.06] hover:text-zinc-50"
            >
              <span>{item.labelKo}</span>
              <ArrowUpRight className="size-3.5 opacity-50" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>

      <div className="mt-10 border-t border-white/[0.08] pt-8">
        <p className="text-[11px] font-medium text-zinc-500">{copy.hubCreator.localWorkbench}</p>
        <p className="mt-1 text-[12px] text-zinc-600">{copy.hubCreator.localWorkbenchHint}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a
            href="/hub/resources"
            className="rounded-full border border-white/10 px-3 py-1.5 text-[12px] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
          >
            My Resources
          </a>
          <a
            href="/hub/create"
            className="rounded-full border border-white/10 px-3 py-1.5 text-[12px] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
          >
            {copy.experienceApp.createService}
          </a>
          <a
            href="/hub/data"
            className="rounded-full border border-white/10 px-3 py-1.5 text-[12px] text-zinc-400 hover:border-white/20 hover:text-zinc-200"
          >
            Reality Data
          </a>
        </div>
      </div>
    </div>
  );
}
