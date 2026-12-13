import Link from "next/link";

const LINKS = [
  { href: "/platform/agent", id: "agent", label: "Agent" },
  { href: "/platform/hub", id: "hub", label: "Hub" },
  { href: "/platform/studio", id: "studio", label: "Studio" },
  { href: "/platform/data", id: "data", label: "Data" },
  { href: "/platform/hybrid", id: "hybrid", label: "Desktop" },
] as const;

export function PlatformNav({
  active,
  tone = "light",
}: {
  active: (typeof LINKS)[number]["id"];
  tone?: "light" | "dark";
}) {
  const dark = tone === "dark";
  return (
    <header
      className={`flex h-12 shrink-0 items-center justify-between px-4 ${
        dark ? "border-b border-white/10 bg-[#101014] text-zinc-100" : "border-b border-black/5 bg-white text-zinc-900"
      }`}
    >
      <Link href="/platform/agent" className="text-sm font-semibold tracking-tight">
        Rimvio
      </Link>
      <nav className="flex items-center gap-1 text-sm">
        {LINKS.map((link) => (
          <Link
            key={link.id}
            href={link.href}
            className={`rounded-full px-3 py-1 ${
              link.id === active
                ? dark
                  ? "bg-violet-500 text-white"
                  : "bg-zinc-900 text-white"
                : dark
                  ? "text-zinc-400 hover:text-white"
                  : "text-zinc-500 hover:text-zinc-900"
            }`}
          >
            {link.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
