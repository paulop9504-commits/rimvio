"use client";

import { useCallback, useEffect, useState } from "react";
import type { StudioQualitySnapshot } from "@/lib/action-platform/studio-quality";

export type QualityHubSection =
  | "validation"
  | "evidence"
  | "publishGate"
  | "versions"
  | "dependencies"
  | "deployments";

export function QualityHubPanel({
  projectId,
  section,
  onClose,
  onFocusDeploy,
}: {
  projectId: string;
  section: QualityHubSection;
  onClose: () => void;
  onFocusDeploy?: () => void;
}) {
  const [snapshot, setSnapshot] = useState<StudioQualitySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/quality`);
      const json = (await response.json()) as {
        ok: boolean;
        snapshot?: StudioQualitySnapshot;
        message?: string;
      };
      if (!json.ok || !json.snapshot) throw new Error(json.message ?? "quality load failed");
      setSnapshot(json.snapshot);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "load failed");
      setSnapshot(null);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void reload();
  }, [reload, section]);

  const title: Record<QualityHubSection, string> = {
    validation: "Validation",
    evidence: "Evidence",
    publishGate: "Publish Gate",
    versions: "Versions",
    dependencies: "Dependencies",
    deployments: "Deployments",
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col border-l border-white/10 bg-[#0e0e12]">
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-2">
        <p className="text-xs font-medium text-zinc-200">{title[section]}</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => void reload()} className="text-[10px] text-zinc-500 hover:text-zinc-300">
            Refresh
          </button>
          <button type="button" onClick={onClose} className="text-[10px] text-zinc-500 hover:text-zinc-300">
            Close
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3 text-[11px] text-zinc-400">
        {loading ? <p>Loading…</p> : null}
        {error ? <p className="text-red-300">{error}</p> : null}
        {snapshot && section === "validation" ? (
          <ul className="space-y-2">
            <li>Guideline: {snapshot.validation.guideline}</li>
            <li>Verified: {snapshot.validation.verified ? "yes" : "no"}</li>
            <li>Ready to publish: {snapshot.validation.readyToPublish ? "yes" : "no"}</li>
            <li>
              Issues:{" "}
              {snapshot.validation.issues.length
                ? snapshot.validation.issues.join(", ")
                : "none"}
            </li>
          </ul>
        ) : null}
        {snapshot && section === "evidence" ? (
          snapshot.evidence.length === 0 ? (
            <p>No evidence yet. Run Test or Composition first.</p>
          ) : (
            <ul className="space-y-2">
              {snapshot.evidence.map((row) => (
                <li key={row.id} className="rounded-lg border border-white/10 bg-black/20 px-2 py-1.5">
                  <p className="font-mono text-[10px] text-zinc-300">{row.id}</p>
                  <p>
                    {row.kind} · {row.outcome ?? "—"} · verified={String(row.verified)}
                  </p>
                  <p className="text-zinc-600">{row.createdAt}</p>
                </li>
              ))}
            </ul>
          )
        ) : null}
        {snapshot && section === "publishGate" ? (
          <div className="space-y-2">
            <p>
              Can publish:{" "}
              <span className={snapshot.publishGate.canPublish ? "text-emerald-300" : "text-amber-300"}>
                {snapshot.publishGate.canPublish ? "yes" : "no"}
              </span>
            </p>
            <p>Release: {snapshot.publishGate.releaseId ?? "none"}</p>
            <p>
              Blockers:{" "}
              {snapshot.publishGate.blockers.length ? snapshot.publishGate.blockers.join(", ") : "none"}
            </p>
            {onFocusDeploy ? (
              <button
                type="button"
                onClick={onFocusDeploy}
                className="rounded-lg bg-violet-500/80 px-3 py-1.5 text-[11px] text-white"
              >
                Open Deploy panel
              </button>
            ) : null}
          </div>
        ) : null}
        {snapshot && section === "versions" ? (
          snapshot.versions.length === 0 ? (
            <p>No release packages yet.</p>
          ) : (
            <ul className="space-y-2">
              {snapshot.versions.map((row) => (
                <li key={row.id} className="rounded-lg border border-white/10 px-2 py-1.5">
                  <p className="text-zinc-200">
                    v{row.version} · {row.id}
                  </p>
                  <p>
                    verified={String(row.verified)} · ready={String(row.readyToPublish)}
                  </p>
                  <p className="text-zinc-600">{row.createdAt}</p>
                </li>
              ))}
            </ul>
          )
        ) : null}
        {snapshot && section === "dependencies" ? (
          snapshot.dependencies.length === 0 ? (
            <p>
              No attached resources. Attach from Resource Pools — stored in{" "}
              <code className="text-violet-200/80">rimvio.resources.json</code>.
            </p>
          ) : (
            <ul className="space-y-2">
              {snapshot.dependencies.map((row) => (
                <li key={`${row.pool}:${row.id}@${row.version}`} className="rounded-lg border border-white/10 px-2 py-1.5">
                  <p className="text-zinc-200">{row.name}</p>
                  <p className="font-mono text-[10px]">
                    {row.pool}:{row.id}@{row.version}
                  </p>
                  <p className={row.resolved ? "text-emerald-400/80" : "text-amber-300"}>
                    {row.resolved ? "resolved" : "missing passport"}
                  </p>
                </li>
              ))}
            </ul>
          )
        ) : null}
        {snapshot && section === "deployments" ? (
          <div className="space-y-2">
            <p>Action: {snapshot.deployments.actionId ?? "not published"}</p>
            <p>Version: {snapshot.deployments.version ?? "—"}</p>
            <p>Status: {snapshot.deployments.status ?? "none"}</p>
            {!snapshot.deployments.actionId ? (
              <p className="text-zinc-600">Publish Gate + Deploy approval required before Hub deployment.</p>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
