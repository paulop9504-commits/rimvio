"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { RimvioLogo } from "@/components/rimvio-logo";
import { copy } from "@/lib/copy/human-ko";
import { RIMVIO_HUB_PUBLIC_ORIGIN } from "@/lib/product/public-surfaces";

const HUB_AGENT_URL = `${RIMVIO_HUB_PUBLIC_ORIGIN}/`;

/** rimvio.com — 맥락·지구 진입만; 실행은 Hub Agent 한 곳. */
export function MainAgentLauncher() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-white px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(2rem,env(safe-area-inset-top))]">
      <RimvioLogo size="md" showWordmark appearance="light" />
      <h1 className="mt-10 max-w-[420px] text-center text-[28px] font-semibold tracking-tight text-[#191f28]">
        {copy.globe.agentHomeGreeting}
      </h1>
      <p className="mt-2 max-w-[400px] text-center text-[15px] leading-relaxed text-[#6b7684]">
        {copy.globe.agentHomeHeroTagline}
      </p>
      <a
        href={HUB_AGENT_URL}
        className="mt-10 inline-flex w-full max-w-[320px] items-center justify-center gap-2 rounded-2xl bg-[#191f28] px-6 py-3.5 text-[15px] font-semibold text-white shadow-[0_8px_32px_rgba(0,0,0,0.12)] transition hover:bg-[#2a3140]"
      >
        {copy.globe.agentHomeExecute}
        <ArrowRight className="size-4" aria-hidden />
      </a>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-[13px] text-[#8b95a1]">
        <Link href="/?surface=globe" className="hover:text-[#4e5968] hover:underline">
          {copy.globe.agentHomeGlobeLink}
        </Link>
        <span aria-hidden>·</span>
        <Link href="/experience" className="hover:text-[#4e5968] hover:underline">
          {copy.experienceApp.mySpace}
        </Link>
        <span aria-hidden>·</span>
        <a
          href={`${RIMVIO_HUB_PUBLIC_ORIGIN}/registry`}
          className="hover:text-[#4e5968] hover:underline"
        >
          {copy.globe.agentHomeHubPromoTitle}
        </a>
      </div>
    </div>
  );
}
