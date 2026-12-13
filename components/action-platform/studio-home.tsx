"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PlatformNav } from "@/components/action-platform/platform-nav";

type Project = { id: string; name: string; updatedAt: string; publishedVersion: string | null };

export function StudioHome() {
  const router = useRouter();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function reload() {
    const response = await fetch("/api/platform/studio/projects");
    const body = (await response.json()) as { projects?: Project[] };
    setProjects(body.projects ?? []);
  }

  useEffect(() => {
    void reload().catch(() => setError("프로젝트를 불러오지 못했습니다."));
  }, []);

  async function createProject() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/platform/studio/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() || "새 Action" }),
      });
      const body = (await response.json()) as { project?: Project; message?: string };
      if (!body.project) {
        setError(body.message ?? "프로젝트를 만들지 못했습니다.");
        return;
      }
      router.push(`/platform/studio/${body.project.id}`);
    } catch {
      setError("프로젝트를 만들지 못했습니다.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#0e0e11] text-zinc-100">
      <PlatformNav active="studio" tone="dark" />
      <main className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-3xl font-semibold tracking-tight">Studio</h1>
        <p className="mt-2 text-sm text-zinc-400">자연어로 Action 파일을 만들고, 검증된 뒤에만 Hub에 올립니다.</p>
        <form
          className="mt-6 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void createProject();
          }}
        >
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="프로젝트 이름"
            className="h-11 flex-1 rounded-2xl border border-white/10 bg-[#16161c] px-4 text-sm outline-none"
          />
          <button type="submit" disabled={pending} className="rounded-2xl bg-violet-500 px-4 text-sm text-white disabled:opacity-40">
            {pending ? "만드는 중" : "만들기"}
          </button>
        </form>
        {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}
        {projects === null ? <div className="mt-6 h-20 animate-pulse rounded-2xl bg-[#16161c]" /> : null}
        {projects && projects.length === 0 ? <p className="mt-6 text-sm text-zinc-500">아직 프로젝트가 없습니다.</p> : null}
        <ul className="mt-6 space-y-2">
          {(projects ?? []).map((project) => (
            <li key={project.id}>
              <Link href={`/platform/studio/${project.id}`} className="block rounded-2xl border border-white/10 bg-[#16161c] px-4 py-3">
                <span className="font-medium">{project.name}</span>
                <span className="mt-1 block text-xs text-zinc-500">
                  {project.publishedVersion ? `Hub v${project.publishedVersion}` : "배포 전"} · {project.updatedAt.slice(0, 16).replace("T", " ")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
