"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PlatformNav } from "@/components/action-platform/platform-nav";
import { rememberStudioProject, studioOpenGroups, type StudioOpenProject } from "@/lib/action-platform/studio-open";

const RECENTS_KEY = "rimvio-studio-recents";

function openedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function readRecents(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function StudioHome() {
  const router = useRouter();
  const [projects, setProjects] = useState<StudioOpenProject[] | null>(null);
  const [recents, setRecents] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setRecents(readRecents());
    void fetch("/api/platform/studio/projects")
      .then((response) => response.json())
      .then((body: { projects?: StudioOpenProject[] }) => setProjects(body.projects ?? []))
      .catch(() => setError("프로젝트를 불러오지 못했습니다."));
  }, []);

  function remember(id: string) {
    const next = rememberStudioProject(recents, id);
    setRecents(next);
    try {
      localStorage.setItem(RECENTS_KEY, JSON.stringify(next));
    } catch {
      /* opening the project still works */
    }
  }

  function openProject(id: string) {
    remember(id);
    router.push(`/platform/studio/${id}`);
  }

  async function createProject() {
    setPending(true);
    setError(null);
    try {
      const response = await fetch("/api/platform/studio/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() || "새 작업" }),
      });
      const body = (await response.json()) as { project?: StudioOpenProject; message?: string };
      if (!body.project) {
        setError(body.message ?? "작업을 만들지 못했습니다.");
        return;
      }
      openProject(body.project.id);
    } catch {
      setError("작업을 만들지 못했습니다.");
    } finally {
      setPending(false);
    }
  }

  const groups = projects ? studioOpenGroups(projects, recents, query) : null;
  const named = groups ? [...groups.recent, ...groups.local].filter((project) => project.name === query.trim()) : [];

  function openNamed() {
    if (named.length === 1) {
      openProject(named[0]!.id);
      return;
    }
    document.getElementById("studio-project-search")?.focus();
  }

  return (
    <div className="min-h-dvh bg-[#0e0e11] text-zinc-100">
      <PlatformNav active="studio" tone="dark" />
      <main className="mx-auto max-w-3xl px-4 py-8">
        <h1 className="text-3xl font-semibold tracking-tight">작업 열기</h1>
        <p className="mt-2 text-sm text-zinc-400">이 컴퓨터의 Studio 작업을 엽니다.</p>
        <input
          id="studio-project-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="프로젝트 찾기"
          className="mt-6 h-11 w-full rounded-2xl border border-white/10 bg-[#16161c] px-4 text-sm outline-none"
        />
        {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}
        {projects === null ? <div className="mt-6 h-20 animate-pulse rounded-2xl bg-[#16161c]" /> : null}
        {groups ? (
          <div className="mt-6 space-y-6">
            <section>
              <h2 className="text-xs text-zinc-500">최근</h2>
              {groups.recent.length === 0 ? <p className="mt-2 text-sm text-zinc-500">최근 연 작업이 없습니다.</p> : null}
              <ProjectList projects={groups.recent} onOpen={remember} />
            </section>
            <section>
              <h2 className="text-xs text-zinc-500">이 컴퓨터</h2>
              {groups.local.length === 0 ? <p className="mt-2 text-sm text-zinc-500">이 컴퓨터의 다른 Studio 작업이 없습니다.</p> : null}
              <ProjectList projects={groups.local} onOpen={remember} />
            </section>
          </div>
        ) : null}
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" className="rounded-2xl border border-white/10 px-4 py-2 text-sm" onClick={openNamed}>
            있는 프로젝트 열기
          </button>
        </div>
        <form
          className="mt-8"
          onSubmit={(event) => {
            event.preventDefault();
            void createProject();
          }}
        >
          <h2 className="text-xs text-zinc-500">새 작업</h2>
          <div className="mt-2 flex gap-2">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="작업 이름"
              className="h-11 flex-1 rounded-2xl border border-white/10 bg-[#16161c] px-4 text-sm outline-none"
            />
            <button type="submit" disabled={pending} className="rounded-2xl bg-white px-4 text-sm text-zinc-900 disabled:opacity-40">
              {pending ? "만드는 중" : "새 작업"}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}

function ProjectList({ projects, onOpen }: { projects: StudioOpenProject[]; onOpen: (id: string) => void }) {
  return (
    <ul className="mt-2 space-y-2">
      {projects.map((project) => (
        <li key={project.id}>
          <Link
            href={`/platform/studio/${project.id}`}
            className="block rounded-2xl border border-white/10 bg-[#16161c] px-4 py-3"
            onClick={() => onOpen(project.id)}
          >
            <span className="font-medium">{project.name}</span>
            <span className="mt-1 block text-xs text-zinc-500">
              {project.publishedVersion ? `Hub v${project.publishedVersion}` : "배포 전"}
              {project.updatedAt ? ` · ${openedAt(project.updatedAt)}` : ""}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
