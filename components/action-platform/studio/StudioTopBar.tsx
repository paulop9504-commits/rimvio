"use client";

import Link from "next/link";

export function StudioTopBar() {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-[#e5eaf1] bg-white px-4 text-[#182230] shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
      <Link href="/platform/agent" className="text-sm font-semibold tracking-tight text-white">
        Rimvio
      </Link>
      <nav className="flex items-center gap-1 text-sm">
        <Link href="/platform/hub" className="rounded-full px-3 py-1 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#182230]">
          Hub
        </Link>
        <Link href="/platform/studio" className="rounded-full bg-[#eaf2ff] px-3 py-1 text-[#2563eb]">
          Studio
        </Link>
        <span className="rounded-full px-3 py-1 text-[#64748b] hover:bg-[#f1f5f9]" title="Hub 리소스 탐색">
          Explore
        </span>
      </nav>
      <div className="mx-auto hidden max-w-md flex-1 md:block">
        <div className="rounded-full border border-[#e5eaf1] bg-[#f8fafc] px-3 py-1.5 text-xs text-[#94a3b8]">
          Search in Project & Resource Pools… <span className="float-right text-zinc-600">⌘K</span>
        </div>
      </div>
      <Link href="/platform/studio/settings" className="text-xs text-zinc-400 hover:text-white">
        Settings
      </Link>
      <Link href="/platform/hybrid" className="text-xs text-[#64748b] hover:text-[#182230]">
        Desktop
      </Link>
    </header>
  );
}
