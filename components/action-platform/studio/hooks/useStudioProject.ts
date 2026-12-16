"use client";

import { useCallback, useEffect, useState } from "react";
import type { ProjectFile, ReleaseInfo } from "@/components/action-platform/studio/types/studio-ui";

export function useStudioProject(projectId: string) {
  const [name, setName] = useState("");
  const [files, setFiles] = useState<ProjectFile[]>([]);
  const [release, setRelease] = useState<ReleaseInfo>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [boundId, setBoundId] = useState(projectId);
  if (boundId !== projectId) {
    setBoundId(projectId);
    setLoading(true);
    setFiles([]);
    setName("");
    setRelease(null);
  }

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}`);
      if (!response.ok) throw new Error("프로젝트를 불러오지 못했습니다.");
      const body = (await response.json()) as {
        project: { name: string };
        files: ProjectFile[];
        release: ReleaseInfo;
      };
      setName(body.project.name);
      setFiles(body.files);
      setRelease(body.release);
      return body.files;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "불러오기 실패");
      return [] as ProjectFile[];
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const saveFile = useCallback(
    async (path: string, contents: string) => {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/files`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path, contents }),
      });
      const body = (await response.json()) as { message?: string };
      if (!response.ok) throw new Error(body.message ?? "저장 실패");
      await reload();
    },
    [projectId, reload],
  );

  return { name, files, release, error, setError, loading, reload, saveFile, setRelease };
}
