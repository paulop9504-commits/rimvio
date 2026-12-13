"use client";

import Link from "next/link";

export function StudioTopBar() {
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-white/10 px-3">
      <Link href="/platform/agent" className="text-sm font-semibold tracking-tight text-white">
        Rimvio
      </Link>
      <nav className="flex items-center gap-1 text-sm">
        <Link href="/platform/hub" className="rounded-full px-3 py-1 text-zinc-400 hover:text-white">
          Hub
        </Link>
        <Link href="/platform/studio" className="rounded-full bg-violet-500/20 px-3 py-1 text-violet-200">
          Studio
        </Link>
        <span className="rounded-full px-3 py-1 text-zinc-600" title="not shipped">
          Explore
        </span>
      </nav>
      <div className="mx-auto hidden max-w-md flex-1 md:block">
        <div className="rounded-full border border-white/10 bg-[#14141a] px-3 py-1.5 text-xs text-zinc-500">
          Search in Project & Resource Pools… <span className="float-right text-zinc-600">⌘K</span>
        </div>
      </div>
      <Link href="/platform/studio/settings" className="text-xs text-zinc-400 hover:text-white">
        Settings
      </Link>
      <Link href="/platform/hybrid" className="text-xs text-zinc-500 hover:text-zinc-300">
        Desktop
      </Link>
    </header>
  );
}
