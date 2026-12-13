"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bot, Boxes } from "lucide-react";
import { copy } from "@/lib/copy/human-ko";
import { cn } from "@/lib/utils";

type ProductAgentHubSidebarNavProps = {
  readonly variant?: "light" | "dark";
  readonly onNavigate?: () => void;
  readonly className?: string;
};

function isAgentPath(pathname: string): boolean {
  return pathname === "/" || pathname.startsWith("/chat");
}

function isHubPath(pathname: string): boolean {
  return pathname.startsWith("/hub");
}

/** 사이드바 — 에이전트 · Hub 전환 (rimvio.com 단일 제품). */
export function ProductAgentHubSidebarNav({
  variant = "light",
  onNavigate,
  className,
}: ProductAgentHubSidebarNavProps) {
  const pathname = usePathname();
  const isDark = variant === "dark";
  const agentActive = isAgentPath(pathname);
  const hubActive = isHubPath(pathname);

  const itemClass = (active: boolean) =>
    cn(
      "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors",
      active
        ? isDark
          ? "bg-white/10 text-zinc-50"
          : "bg-black/[0.06] text-[#191f28]"
        : isDark
          ? "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-200"
          : "text-[#6b7684] hover:bg-black/[0.04] hover:text-[#191f28]",
    );

  return (
    <nav className={cn("px-2 pb-2", className)} aria-label={copy.product.surfaces.navAria}>
      <p
        className={cn(
          "mb-1 px-2.5 pt-1 text-[11px] font-medium",
          isDark ? "text-zinc-600" : "text-[#9ca3af]",
        )}
      >
        {copy.product.surfaces.sectionLabel}
      </p>
      <Link
        href="/"
        onClick={onNavigate}
        className={itemClass(agentActive)}
        aria-current={agentActive ? "page" : undefined}
      >
        <Bot className="size-4 shrink-0 opacity-80" aria-hidden />
        {copy.product.surfaces.agent}
      </Link>
      <Link
        href="/hub"
        onClick={onNavigate}
        className={itemClass(hubActive)}
        aria-current={hubActive ? "page" : undefined}
      >
        <Boxes className="size-4 shrink-0 opacity-80" aria-hidden />
        {copy.product.surfaces.hub}
      </Link>
    </nav>
  );
}
