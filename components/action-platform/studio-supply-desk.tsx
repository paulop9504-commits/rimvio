"use client";

import { useEffect, useState } from "react";
import { STUDIO_SUPPLY_LABEL, type StudioSupply, type StudioSupplySlot } from "@/lib/action-platform/studio-supply";

type Turn = { utterance: string; supply: StudioSupply; path: string };

export function StudioSupplyDesk({ projectId, onOpenIde }: { projectId: string; onOpenIde: () => void }) {
  const [slots, setSlots] = useState<StudioSupplySlot[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [utterance, setUtterance] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openPath, setOpenPath] = useState<string | null>(null);

  useEffect(() => {
    void fetch(`/api/platform/studio/projects/${projectId}/supply`)
      .then((response) => response.json())
      .then((body: { slots?: StudioSupplySlot[] }) => setSlots(body.slots ?? []))
      .catch(() => setError("공급 상태를 불러오지 못했습니다."));
  }, [projectId]);

  async function submit() {
    const text = utterance.trim();
    if (!text || pending) return;
    setPending(true);
    setError(null);
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/supply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ utterance: text }),
      });
      const body = (await response.json()) as { supply?: StudioSupply; path?: string; slots?: StudioSupplySlot[]; message?: string };
      if (!body.supply || !body.path) {
        setError(body.message ?? "받지 못했습니다.");
        return;
      }
      setTurns((current) => [...current, { utterance: text, supply: body.supply!, path: body.path! }]);
      setSlots(body.slots ?? []);
      setUtterance("");
    } catch {
      setError("받지 못했습니다.");
    } finally {
      setPending(false);
    }
  }

  const open = [...turns].reverse().find((turn) => turn.path === openPath) ?? null;

  return (
    <div className="flex h-dvh bg-[#1c1c1c] text-[#ececec]">
      <aside className="flex w-[248px] shrink-0 flex-col bg-[#141414] p-2">
        <button type="button" className="h-8 rounded-md px-2 text-left text-[13px] text-zinc-200 hover:bg-white/5" onClick={onOpenIde}>
          파일 작업장
        </button>
        <p className="px-2 pb-1 pt-4 text-[11px] text-zinc-500">받은 것</p>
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
        <header className="flex h-11 items-center px-4 text-[13px] text-zinc-300">Studio</header>
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="mx-auto w-full max-w-[760px] flex-1 overflow-y-auto px-6 py-4">
              {turns.map((turn) => (
                <div key={turn.path} className="mb-4 space-y-2 text-sm">
                  <p className="ml-auto w-fit rounded-2xl bg-[#2f2f2f] px-3 py-2">{turn.utterance}</p>
                  <p className="text-zinc-400">{STUDIO_SUPPLY_LABEL[turn.supply.kind]}으로 받았습니다.</p>
                  <button type="button" className="rounded-lg border border-white/10 px-3 py-2 text-left text-zinc-200" onClick={() => setOpenPath(turn.path)}>
                    {turn.path}
                  </button>
                </div>
              ))}
              {error ? <p className="text-sm text-red-300">{error}</p> : null}
            </div>
            <form
              className="mx-auto mb-4 w-full max-w-[760px] px-6"
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
            >
              <div className="flex items-end justify-between rounded-2xl border border-white/10 bg-[#2a2a2a] px-3 py-3">
                <textarea
                  value={utterance}
                  onChange={(event) => setUtterance(event.target.value)}
                  rows={2}
                  placeholder="실행, 사실, 방법, 순서, 검사 중 하나를 입력"
                  className="min-h-12 flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-zinc-500"
                />
                <button type="submit" disabled={pending || utterance.trim().length === 0} className="rounded-full bg-white px-3 py-1 text-sm text-zinc-900 disabled:opacity-40">
                  보내기
                </button>
              </div>
            </form>
          </div>
          {open ? (
            <aside className="w-[420px] shrink-0 border-l border-white/10 bg-[#181818] p-4">
              <div className="mb-3 flex items-center justify-between text-sm">
                <span>{open.path}</span>
                <button type="button" className="text-zinc-400" onClick={() => setOpenPath(null)}>
                  닫기
                </button>
              </div>
              <pre className="overflow-auto text-xs leading-5 text-zinc-300">{JSON.stringify(open.supply, null, 2)}</pre>
            </aside>
          ) : null}
        </div>
      </section>
    </div>
  );
}
