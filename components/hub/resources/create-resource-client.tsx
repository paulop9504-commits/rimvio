"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CREATE_RESOURCE_OPTIONS, type UnifiedResourceType } from "@/lib/unified-resource/types";

export function CreateResourceClient() {
  const router = useRouter();
  const [busy, setBusy] = useState<UnifiedResourceType | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create(type: UnifiedResourceType) {
    setBusy(type);
    setError(null);
    try {
      const res = await fetch("/api/platform/unified-resources", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ creatorId: "guest", resourceType: type, title: `새 ${type}` }),
      });
      const json = (await res.json()) as { ok: boolean; resource?: { resourceId: string }; message?: string };
      if (!json.ok || !json.resource) throw new Error(json.message ?? "create failed");
      const id = json.resource.resourceId;

      if (type === "action" || type === "tool" || type === "data") {
        const project = await fetch("/api/platform/studio/projects", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: `${type} ${id.slice(-6)}` }),
        });
        const proj = (await project.json()) as { project?: { id: string } };
        if (proj.project?.id) {
          await fetch(`/api/platform/unified-resources/${id}`, {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              title: type === "data" ? "Data workspace" : "Studio Action",
              payload: {
                kind: "studio",
                studio: {
                  studioProjectId: proj.project.id,
                  workspaceTab: type === "data" ? "data" : "action",
                },
              },
            }),
          });
          router.push(
            type === "data"
              ? `/platform/studio/${proj.project.id}`
              : `/platform/studio/${proj.project.id}`,
          );
          return;
        }
      }
      router.push(`/hub/resources/${id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "만들지 못했습니다.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">Create Resource</p>
      <h1 className="mt-1 text-2xl font-semibold text-zinc-50">어떤 자원을 만드시나요?</h1>
      <p className="mt-2 text-sm text-zinc-500">유형마다 전용 작업장으로 갑니다. 한 편집기에 모두 넣지 않습니다.</p>
      {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}
      <ul className="mt-8 grid gap-3 sm:grid-cols-2">
        {CREATE_RESOURCE_OPTIONS.filter((row) => row.type !== "tool").map((row) => (
          <li key={row.type}>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void create(row.type)}
              className="w-full rounded-2xl border border-white/10 bg-[#12141b] p-4 text-left hover:border-violet-400/40 disabled:opacity-40"
            >
              <p className="font-medium text-zinc-100">{row.label}</p>
              <p className="mt-1 text-[12px] text-zinc-500">{row.description}</p>
              <p className="mt-3 text-[11px] text-zinc-600">
                {row.workspace === "studio"
                  ? "→ 기존 Studio"
                  : row.workspace === "stub"
                    ? "→ 설정만 (런타임 미배포)"
                    : "→ 전용 폼"}
              </p>
              {busy === row.type ? <p className="mt-2 text-[12px] text-violet-300">만드는 중…</p> : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
