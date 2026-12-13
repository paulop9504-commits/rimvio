"use client";

import type { ReleaseInfo } from "@/components/action-platform/studio/types/studio-ui";

export function ReleasePanel({
  release,
  verified,
  approved,
  setApproved,
  releaseNotes,
  setReleaseNotes,
  pending,
  onPublish,
}: {
  release: ReleaseInfo;
  verified: boolean;
  approved: boolean;
  setApproved: (value: boolean) => void;
  releaseNotes: string;
  setReleaseNotes: (value: string) => void;
  pending: string | null;
  onPublish: () => void;
}) {
  return (
    <div className="space-y-2 border-t border-white/10 p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-zinc-200">Deploy</p>
        <span
          className={`rounded-full px-2 py-0.5 text-[10px] ${
            verified ? "bg-emerald-500/20 text-emerald-300" : "bg-white/5 text-zinc-500"
          }`}
        >
          {verified ? "Ready to deploy" : "Not ready"}
        </span>
      </div>
      <p className="text-[11px] text-zinc-500">Version {release?.id ? "from release package" : "0.1.0"}</p>
      <textarea
        value={releaseNotes}
        onChange={(event) => setReleaseNotes(event.target.value)}
        rows={2}
        className="w-full resize-none rounded-lg border border-white/10 bg-[#16161c] px-2 py-1.5 text-[11px] outline-none"
      />
      <label className="flex items-start gap-2 text-[11px] text-zinc-400">
        <input type="checkbox" checked={approved} onChange={(event) => setApproved(event.target.checked)} className="mt-0.5" />
        Hub 배포를 승인합니다. 검증되지 않은 패키지는 배포되지 않습니다.
      </label>
      <button
        type="button"
        onClick={onPublish}
        disabled={!approved || pending !== null || !release?.readyToPublish}
        className="w-full rounded-xl bg-violet-500 py-2.5 text-sm font-medium text-white disabled:opacity-40"
      >
        {pending === "publish" ? "Deploying…" : "🚀 Deploy"}
      </button>
      {!release?.readyToPublish ? (
        <p className="text-[10px] text-zinc-600">검증된 Release Package가 있을 때만 Deploy가 활성화됩니다.</p>
      ) : null}
    </div>
  );
}
