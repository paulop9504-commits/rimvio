"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ExternalLink } from "lucide-react";
import {
  buildCreatorHubUrl,
  resolveHubPathFromEmbedSegments,
} from "@/lib/hub-bridge/creator-hub-links";
import { copy } from "@/lib/copy/human-ko";

type CreatorHubEmbedProps = {
  readonly segments?: readonly string[];
};

export function CreatorHubEmbed({ segments }: CreatorHubEmbedProps) {
  const hubPath = useMemo(() => resolveHubPathFromEmbedSegments(segments), [segments]);
  const src = buildCreatorHubUrl(hubPath);
  const external = buildCreatorHubUrl(hubPath);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0c0e12] px-3 py-2">
        <p className="min-w-0 truncate font-mono text-[11px] text-zinc-500">{hubPath}</p>
        <a
          href={external}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-violet-300 hover:text-violet-200"
        >
          {copy.hubCreator.openNewTab}
          <ExternalLink className="size-3" aria-hidden />
        </a>
      </div>
      <iframe
        title={copy.hubCreator.embedTitle}
        src={src}
        className="min-h-0 w-full flex-1 border-0 bg-[#111113]"
        style={{ minHeight: "calc(100dvh - 7.5rem)" }}
        allow="clipboard-read; clipboard-write; fullscreen"
        referrerPolicy="strict-origin-when-cross-origin"
      />
      <p className="shrink-0 border-t border-white/[0.06] px-3 py-2 text-center text-[10px] text-zinc-600">
        {copy.hubCreator.embedHint}{" "}
        <Link href="/hub" className="text-zinc-400 underline-offset-2 hover:underline">
          {copy.hubCreator.embedHintLink}
        </Link>
      </p>
    </div>
  );
}