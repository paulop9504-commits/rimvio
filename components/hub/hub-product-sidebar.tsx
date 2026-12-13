"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Database, Plus } from "lucide-react";
import { RimvioLogo } from "@/components/rimvio-logo";
import { ProductAgentHubSidebarNav } from "@/components/product/product-agent-hub-sidebar-nav";
import { CREATOR_HUB_LINKS } from "@/lib/hub-bridge/creator-hub-links";
import { copy } from "@/lib/copy/human-ko";
import { cn } from "@/lib/utils";

const LOCAL_HUB_LINKS = [
  { href: "/hub/resources", label: "My Resources" },
  { href: "/hub/resources/new", label: "Create Resource" },
  { href: "/hub/create", label: copy.experienceApp.createService },
  { href: "/hub/data", label: "Reality Data" },
] as const;

export function HubProductSidebar({ className }: { className?: string }) {
  const pathname = usePathname();

  return (
    <aside
      className={cn(
        "flex h-full w-[260px] min-w-[260px] shrink-0 flex-col border-r border-white/[0.06] bg-[#08080c]",
        className,
      )}
      data-hub-product-sidebar
    >
      <div className="px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <Link href="/" className="inline-flex min-w-0" aria-label={copy.brand.name}>
          <RimvioLogo size="xs" showWordmark appearance="white" />
        </Link>
      </div>

      <ProductAgentHubSidebarNav variant="dark" />

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 rimvio-scroll-touch">
        <p className="mb-1 px-2.5 pt-2 text-[11px] font-medium text-zinc-600">
          {copy.hubCreator.sidebarSection}
        </p>
        <ul className="space-y-0.5">
          <li>
            <Link
              href="/hub"
              className={cn(
                "flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors",
                pathname === "/hub"
                  ? "bg-white/10 font-medium text-zinc-100"
                  : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-200",
              )}
            >
              {copy.hubCreator.ingressTitle}
            </Link>
          </li>
          {CREATOR_HUB_LINKS.map((item) => {
            const active =
              pathname === item.embedHref ||
              (item.embedHref !== "/hub/creator" &&
                pathname.startsWith(item.embedHref));
            return (
              <li key={item.id}>
                <Link
                  href={item.embedHref}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors",
                    active
                      ? "bg-white/10 font-medium text-zinc-100"
                      : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-200",
                  )}
                >
                  <span className="truncate">{item.labelKo}</span>
                </Link>
              </li>
            );
          })}
        </ul>

        <p className="mb-1 mt-4 px-2.5 text-[11px] font-medium text-zinc-600">
          {copy.hubCreator.localWorkbench}
        </p>
        <ul className="space-y-0.5">
          {LOCAL_HUB_LINKS.map((link) => {
            const active =
              link.href === "/hub/resources"
                ? pathname === "/hub/resources" ||
                  (pathname.startsWith("/hub/resources/") && !pathname.startsWith("/hub/resources/new"))
                : pathname === link.href || pathname.startsWith(`${link.href}/`);
            return (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] transition-colors",
                    active
                      ? "bg-white/10 font-medium text-zinc-100"
                      : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-200",
                  )}
                >
                  {link.href === "/hub/create" || link.href === "/hub/resources/new" ? (
                    <Plus className="size-4 shrink-0" aria-hidden />
                  ) : (
                    <Database className="size-4 shrink-0" aria-hidden />
                  )}
                  <span className="truncate">{link.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
