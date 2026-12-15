"use client";

import { useEffect, useState } from "react";
import {
  STUDIO_SUPPLY_LABEL,
  applyStudioPageRoute,
  createStudioWorkspace,
  linkStudioResult,
  type StudioSupply,
  type StudioSupplySlot,
  type StudioWorkspace,
} from "@/lib/action-platform/studio-supply";

type Proposal = { kind: StudioWorkspace["kind"]; title: string; reason: string; utterance: string };

function storageKey(projectId: string): string {
  return `rimvio-studio-pages-${projectId}`;
}

export function StudioSupplyDesk({ projectId, onOpenIde }: { projectId: string; onOpenIde: () => void }) {
  const [slots, setSlots] = useState<StudioSupplySlot[]>([]);
  const [pages, setPages] = useState<StudioWorkspace[]>([createStudioWorkspace("work", "새 작업", "action")]);
  const [activeId, setActiveId] = useState("work");
  const [ready, setReady] = useState(false);
  const [utterance, setUtterance] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey(projectId));
      if (saved) {
        const parsed = JSON.parse(saved) as { pages?: StudioWorkspace[]; activeId?: string };
        if (parsed.pages?.length) {
          setPages(parsed.pages);
          setActiveId(parsed.activeId && parsed.pages.some((page) => page.id === parsed.activeId) ? parsed.activeId : parsed.pages[0]!.id);
        }
      }
    } catch {
      /* keep the first page */
    }
    setReady(true);
    void fetch(`/api/platform/studio/projects/${projectId}/supply`)
      .then((response) => response.json())
      .then((body: { slots?: StudioSupplySlot[] }) => setSlots(body.slots ?? []))
      .catch(() => setError("공급 상태를 불러오지 못했습니다."));
  }, [projectId]);

  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(storageKey(projectId), JSON.stringify({ pages, activeId }));
    } catch {
      /* the project files still hold what was received */
    }
  }, [pages, activeId, ready, projectId]);

  const active = pages.find((page) => page.id === activeId) ?? pages[0] ?? null;

  async function receive(text: string, pageId: string) {
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/supply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ utterance: text }),
      });
      const body = (await response.json()) as { supply?: StudioSupply; path?: string; slots?: StudioSupplySlot[]; message?: string };
      if (!body.path) {
        setError(body.message ?? "받지 못했습니다.");
        return;
      }
      setSlots(body.slots ?? []);
      setPages((current) =>
        current.map((page) => (page.id === pageId && !page.files.includes(body.path!) ? { ...page, files: [...page.files, body.path!] } : page)),
      );
    } catch {
      setError("받지 못했습니다.");
    } finally {
      setPending(false);
    }
  }

  function submit(text: string) {
    const trimmed = text.trim();
    if (!trimmed || pending) return;
    const next = applyStudioPageRoute(pages, activeId, trimmed, () => `page_${Date.now().toString(36)}`);
    setPages(next.pages);
    setActiveId(next.activeId);
    setProposal(next.proposal);
    setUtterance("");
    if (next.receiveOn) void receive(trimmed, next.receiveOn);
  }

  function confirmProposal(open: boolean) {
    if (!proposal) return;
    if (open) {
      const id = `page_${Date.now().toString(36)}`;
      const page = createStudioWorkspace(id, proposal.title || "새 작업", proposal.kind);
      page.conversation = [proposal.utterance];
      setPages((current) => [...current, page]);
      setActiveId(id);
      void receive(proposal.utterance, id);
    } else if (active) {
      setPages((current) =>
        current.map((page) =>
          page.id === active.id ? { ...page, conversation: [...page.conversation, proposal.utterance], history: [...page.history, "stay"] } : page,
        ),
      );
      void receive(proposal.utterance, active.id);
    }
    setProposal(null);
  }

  function bring(fromId: string) {
    if (!active || fromId === active.id) return;
    const source = pages.find((page) => page.id === fromId);
    const result = source?.artifacts.at(-1) || source?.conversation.at(-1);
    if (!source || !result) return;
    const route = linkStudioResult(source.id, active.id, result);
    const line = `${source.title}에서 가져왔습니다: ${route.result}`;
    setPages((current) =>
      current.map((page) =>
        page.id === active.id
          ? { ...page, conversation: [...page.conversation, line], history: [...page.history, `link:${source.id}`] }
          : page,
      ),
    );
  }

  return (
    <div className="flex h-dvh bg-[#1c1c1c] text-[#ececec]">
      <aside className="flex w-[248px] shrink-0 flex-col bg-[#141414] p-2">
        <button type="button" className="h-8 rounded-md px-2 text-left text-[13px] text-zinc-200 hover:bg-white/5" onClick={onOpenIde}>
          파일 작업장
        </button>
        <p className="px-2 pb-1 pt-4 text-[11px] text-zinc-500">작업</p>
        <ul className="min-h-0 flex-1 overflow-y-auto">
          {pages.map((page) => (
            <li key={page.id}>
              <button
                type="button"
                className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] ${page.id === active?.id ? "bg-white/10 text-zinc-100" : "text-zinc-300 hover:bg-white/5"}`}
                onClick={() => setActiveId(page.id)}
              >
                <span className="shrink-0 text-zinc-500">{STUDIO_SUPPLY_LABEL[page.kind]}</span>
                <span className="truncate">{page.title}</span>
              </button>
              {page.id !== active?.id && (page.artifacts.length > 0 || page.conversation.length > 0) ? (
                <button type="button" className="mb-1 ml-2 text-[11px] text-zinc-400 hover:text-zinc-200" onClick={() => bring(page.id)}>
                  가져오기
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="px-2 pb-1 pt-3 text-[11px] text-zinc-500">받은 것</p>
        <ul>
          {(slots.length ? slots : (Object.keys(STUDIO_SUPPLY_LABEL) as Array<keyof typeof STUDIO_SUPPLY_LABEL>).map((kind) => ({
            kind,
            label: STUDIO_SUPPLY_LABEL[kind],
            present: false,
            path: null,
            name: null,
          }))).map((slot) => (
            <li key={slot.kind} className="flex h-7 items-center justify-between px-2 text-[13px]">
              <span className="text-zinc-300">{slot.label}</span>
              <span className="text-zinc-500">{slot.present ? "있음" : "없음"}</span>
            </li>
          ))}
        </ul>
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-11 items-center gap-2 px-4 text-[13px] text-zinc-300">
          <span>{active ? STUDIO_SUPPLY_LABEL[active.kind] : "Studio"}</span>
          <span className="truncate text-zinc-500">{active?.title}</span>
        </header>
        <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col px-6 py-4">
          <div className="flex-1 space-y-3 overflow-y-auto text-sm">
            {active?.conversation.map((line, index) => (
              <p key={`${active.id}-${index}`} className="rounded-2xl bg-[#2f2f2f] px-3 py-2 text-zinc-100">
                {line}
              </p>
            ))}
            {active?.files.map((file) => (
              <p key={file} className="text-zinc-500">
                {file}
              </p>
            ))}
            {proposal ? (
              <div className="space-y-2 rounded-2xl border border-white/10 px-3 py-3 text-zinc-300">
                <p>{proposal.reason}</p>
                <div className="flex gap-2">
                  <button type="button" className="rounded-full bg-white px-3 py-1 text-sm text-zinc-900" onClick={() => confirmProposal(true)}>
                    새 페이지
                  </button>
                  <button type="button" className="rounded-full border border-white/10 px-3 py-1 text-sm" onClick={() => confirmProposal(false)}>
                    이 페이지
                  </button>
                </div>
              </div>
            ) : null}
            {error ? <p className="text-red-300">{error}</p> : null}
          </div>
          <form
            className="mt-3"
            onSubmit={(event) => {
              event.preventDefault();
              submit(utterance);
            }}
          >
            <div className="flex items-end justify-between rounded-2xl border border-white/10 bg-[#2a2a2a] px-3 py-3">
              <textarea
                value={utterance}
                onChange={(event) => setUtterance(event.target.value)}
                rows={2}
                placeholder="이 페이지에서 이어 하거나, 사실·방법을 새로 열기"
                className="min-h-12 flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-zinc-500"
              />
              <button type="submit" disabled={pending || utterance.trim().length === 0} className="rounded-full bg-white px-3 py-1 text-sm text-zinc-900 disabled:opacity-40">
                보내기
              </button>
            </div>
          </form>
        </div>
      </section>
    </div>
  );
}
