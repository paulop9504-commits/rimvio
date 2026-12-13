"use client";

import { Menu } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { copy } from "@/lib/copy/human-ko";
import { HubProductSidebar } from "@/components/hub/hub-product-sidebar";

/** Hub 영역 — 모바일 메뉴 + 데스크톱 사이드바. */
export function HubProductShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const creatorEmbed = pathname.startsWith("/hub/creator");

  return (
    <div
      className={
        creatorEmbed
          ? "flex h-dvh w-full overflow-hidden bg-[#0c0e12] text-zinc-100"
          : "flex min-h-dvh w-full bg-[#0c0e12] text-zinc-100"
      }
    >
      <div className="hidden h-dvh md:flex">
        <HubProductSidebar className="sticky top-0 h-dvh" />
      </div>
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/60"
            aria-label={copy.globe.agentHomeCloseSidebar}
            onClick={() => setMobileOpen(false)}
          />
          <div
            className="relative h-full w-[min(86vw,280px)] shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            role="presentation"
          >
            <HubProductSidebar className="h-full" />
          </div>
        </div>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] px-3 md:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="flex size-9 items-center justify-center rounded-lg border border-white/10 text-zinc-300"
            aria-label={copy.globe.agentHomeOpenSidebar}
          >
            <Menu className="size-5" aria-hidden />
          </button>
          <span className="text-sm font-medium text-zinc-300">{copy.product.surfaces.hub}</span>
        </header>
        <div
          className={
            creatorEmbed
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : "min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
          }
        >
          {children}
        </div>
      </div>
    </div>
  );
}
