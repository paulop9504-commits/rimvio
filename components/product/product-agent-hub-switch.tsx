"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { copy } from "@/lib/copy/human-ko";
import { cn } from "@/lib/utils";

export type ProductSurfaceId = "agent" | "hub";

type ProductAgentHubSwitchProps = {
  readonly active?: ProductSurfaceId;
  readonly variant?: "light" | "dark";
  readonly className?: string;
};

function resolveActive(pathname: string, explicit?: ProductSurfaceId): ProductSurfaceId {
  if (explicit) {
    return explicit;
  }
  return pathname === "/" || pathname.startsWith("/chat") ? "agent" : "hub";
}

/** rimvio.com — 에이전트 실행과 Hub 제작이 같은 제품 안에 공존. */
export function ProductAgentHubSwitch({
  active,
  variant = "light",
  className,
}: ProductAgentHubSwitchProps) {
  const pathname = usePathname();
  const current = resolveActive(pathname, active);
  const isDark = variant === "dark";

  const shell = cn(
    "inline-flex rounded-full border p-0.5",
    isDark ? "border-white/10 bg-white/[0.04]" : "border-black/[0.08] bg-black/[0.03]",
    className,
  );

  const tab = (surface: ProductSurfaceId, href: string, label: string) => {
    const on = current === surface;
    return (
      <Link
        href={href}
        className={cn(
          "rounded-full px-3 py-1 text-[12px] font-semibold transition-colors",
          on
            ? isDark
              ? "bg-white text-zinc-950"
              : "bg-[#191f28] text-white"
            : isDark
              ? "text-zinc-400 hover:text-zinc-200"
              : "text-[#6b7684] hover:text-[#191f28]",
        )}
        aria-current={on ? "page" : undefined}
      >
        {label}
      </Link>
    );
  };

  return (
    <nav className={shell} aria-label={copy.product.surfaces.navAria}>
      {tab("agent", "/", copy.product.surfaces.agent)}
      {tab("hub", "/hub", copy.product.surfaces.hub)}
    </nav>
  );
}
