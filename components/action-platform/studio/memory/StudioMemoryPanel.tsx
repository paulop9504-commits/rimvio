"use client";

import { useEffect, useRef, useState } from "react";

const KINDS = [
  ["language", "언어"],
  ["structure", "구조"],
  ["style", "스타일"],
  ["naming", "이름"],
  ["api", "API"],
  ["data", "데이터"],
  ["test", "테스트"],
  ["security", "보안"],
  ["forbidden", "금지"],
  ["dependency", "의존성"],
  ["run", "실행"],
] as const;

type RuleKind = (typeof KINDS)[number][0];

type StudioRule = { id: string; kind: RuleKind; text: string; source: "detected" | "user" };

type ContextBody = {
  ok?: boolean;
  message?: string;
  rules?: StudioRule[];
  memory?: {
    purpose?: string;
    nextStep?: string;
    recentFiles?: string[];
    revisions?: Array<{ summary?: string }>;
  };
  mismatches?: Array<{ path: string; note: string }>;
  conflicts?: Array<{ note?: string }>;
};

function kindLabel(kind: string): string {
  return KINDS.find((item) => item[0] === kind)?.[1] ?? kind;
}

function isKind(value: string): value is RuleKind {
  return KINDS.some((item) => item[0] === value);
}

export function StudioMemoryPanel({
  projectId,
  fileStamp,
  onOpenFile,
}: {
  projectId: string;
  fileStamp: string;
  onOpenFile: (path: string) => void;
}) {
  const dirty = useRef(false);
  const seenProject = useRef(projectId);
  const [purpose, setPurpose] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [userRules, setUserRules] = useState<Array<{ kind: RuleKind; text: string }>>([]);
  const [detected, setDetected] = useState<StudioRule[]>([]);
  const [mismatches, setMismatches] = useState<Array<{ path: string; note: string }>>([]);
  const [conflicts, setConflicts] = useState(0);
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const [revision, setRevision] = useState("");
  const [message, setMessage] = useState("불러오는 중");
  const [saving, setSaving] = useState(false);

  if (seenProject.current !== projectId) {
    seenProject.current = projectId;
    dirty.current = false;
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/platform/studio/projects/${projectId}/context`);
        const body = (await response.json()) as ContextBody;
        if (cancelled) return;
        if (!response.ok) {
          setMessage(body.message ?? "규칙을 불러오지 못했습니다.");
          return;
        }
        const rules = body.rules ?? [];
        setDetected(rules.filter((rule) => rule.source === "detected"));
        setMismatches(body.mismatches ?? []);
        setConflicts(body.conflicts?.length ?? 0);
        setRecentFiles(body.memory?.recentFiles ?? []);
        setRevision(body.memory?.revisions?.[0]?.summary ?? "");
        if (!dirty.current) {
          setPurpose(body.memory?.purpose ?? "");
          setNextStep(body.memory?.nextStep ?? "");
          setUserRules(
            rules
              .filter((rule) => rule.source === "user" && isKind(rule.kind))
              .map((rule) => ({ kind: rule.kind, text: rule.text })),
          );
        }
        setMessage("");
      } catch {
        if (!cancelled) setMessage("규칙을 불러오지 못했습니다.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, fileStamp]);

  async function save() {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(`/api/platform/studio/projects/${projectId}/context`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          purpose,
          nextStep,
          rules: userRules.filter((rule) => rule.text.trim()),
        }),
      });
      const body = (await response.json()) as ContextBody;
      if (!response.ok) throw new Error(body.message ?? "저장하지 못했습니다.");
      const rules = body.rules ?? [];
      dirty.current = false;
      setPurpose(body.memory?.purpose ?? "");
      setNextStep(body.memory?.nextStep ?? "");
      setUserRules(
        rules
          .filter((rule) => rule.source === "user" && isKind(rule.kind))
          .map((rule) => ({ kind: rule.kind, text: rule.text })),
      );
      setDetected(rules.filter((rule) => rule.source === "detected"));
      setMismatches(body.mismatches ?? []);
      setConflicts(body.conflicts?.length ?? 0);
      setRecentFiles(body.memory?.recentFiles ?? []);
      setRevision(body.memory?.revisions?.[0]?.summary ?? "");
      setMessage("저장됨");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  }

  const shownDetected = detected.slice(0, 6);

  return (
    <section className="border-t border-white/10 px-3 py-3" aria-label="규칙과 기억">
      <p className="text-[10px] uppercase tracking-wide text-zinc-500">규칙 · 기억</p>
      <label className="mt-2 block text-[11px] text-zinc-500">
        목적
        <input
          value={purpose}
          onChange={(event) => {
            dirty.current = true;
            setPurpose(event.target.value);
          }}
          aria-label="프로젝트 목적"
          placeholder="이 프로젝트가 하는 일"
          className="mt-1 w-full rounded-md bg-white/5 px-2 py-1 text-[12px] text-zinc-200 outline-none placeholder:text-zinc-600"
        />
      </label>
      <label className="mt-2 block text-[11px] text-zinc-500">
        다음 단계
        <input
          value={nextStep}
          onChange={(event) => {
            dirty.current = true;
            setNextStep(event.target.value);
          }}
          aria-label="다음 단계"
          placeholder="다음에 할 일"
          className="mt-1 w-full rounded-md bg-white/5 px-2 py-1 text-[12px] text-zinc-200 outline-none placeholder:text-zinc-600"
        />
      </label>
      <p className="mt-3 text-[11px] text-zinc-500">사용자 규칙</p>
      <ul className="mt-1 space-y-1">
        {userRules.length === 0 ? <li className="text-[12px] text-zinc-600">사용자 규칙이 없습니다.</li> : null}
        {userRules.map((rule, index) => (
          <li key={`${rule.kind}-${index}`} className="flex gap-1">
            <select
              value={rule.kind}
              aria-label={`사용자 규칙 ${index + 1} 종류`}
              onChange={(event) => {
                const kind = event.target.value;
                if (!isKind(kind)) return;
                dirty.current = true;
                setUserRules((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, kind } : item)));
              }}
              className="w-16 shrink-0 rounded-md bg-white/5 px-1 py-1 text-[11px] text-zinc-300 outline-none"
            >
              {KINDS.map((item) => (
                <option key={item[0]} value={item[0]}>
                  {item[1]}
                </option>
              ))}
            </select>
            <input
              value={rule.text}
              aria-label={`사용자 규칙 ${index + 1}`}
              onChange={(event) => {
                dirty.current = true;
                const text = event.target.value;
                setUserRules((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, text } : item)));
              }}
              className="min-w-0 flex-1 rounded-md bg-white/5 px-2 py-1 text-[12px] text-zinc-200 outline-none"
            />
            <button
              type="button"
              className="text-[11px] text-zinc-500 hover:text-zinc-200"
              onClick={() => {
                dirty.current = true;
                setUserRules((current) => current.filter((_, itemIndex) => itemIndex !== index));
              }}
            >
              삭제
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="mt-1 text-[11px] text-zinc-400 hover:text-zinc-200"
        onClick={() => {
          dirty.current = true;
          setUserRules((current) => [...current, { kind: "style", text: "" }]);
        }}
      >
        규칙 추가
      </button>
      <p className="mt-3 text-[11px] text-zinc-500">감지된 규칙</p>
      <ul className="mt-1 space-y-1">
        {shownDetected.length === 0 ? <li className="text-[12px] text-zinc-600">감지된 규칙이 없습니다.</li> : null}
        {shownDetected.map((rule) => (
          <li key={rule.id} className="text-[12px] text-zinc-400">
            <span className="text-zinc-500">{kindLabel(rule.kind)}</span> {rule.text}
          </li>
        ))}
        {detected.length > shownDetected.length ? (
          <li className="text-[11px] text-zinc-600">외 {detected.length - shownDetected.length}개</li>
        ) : null}
      </ul>
      {conflicts > 0 ? <p className="mt-2 text-[11px] text-amber-200/90">사용자 규칙을 유지합니다. 정책을 바꾸지 않습니다.</p> : null}
      {mismatches.length > 0 ? (
        <ul className="mt-2 space-y-1">
          {mismatches.map((item) => (
            <li key={item.path} className="text-[11px] text-amber-200/80">
              {item.path} · {item.note}
            </li>
          ))}
        </ul>
      ) : null}
      {recentFiles.length > 0 ? (
        <>
          <p className="mt-3 text-[11px] text-zinc-500">최근 파일</p>
          <ul className="mt-1">
            {recentFiles.map((file) => (
              <li key={file}>
                <button
                  type="button"
                  onClick={() => onOpenFile(file)}
                  className="w-full truncate rounded-md px-2 py-1 text-left text-[12px] text-zinc-300 hover:bg-white/5"
                >
                  {file}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {revision ? <p className="mt-2 text-[11px] text-zinc-500">기록 · {revision}</p> : null}
      <div className="mt-2 flex items-center gap-2">
        <button type="button" onClick={() => void save()} disabled={saving} className="text-[12px] text-violet-200 disabled:opacity-40">
          {saving ? "저장 중" : "저장"}
        </button>
        {message ? (
          <p className="text-[11px] text-zinc-500" role="status">
            {message}
          </p>
        ) : null}
      </div>
    </section>
  );
}
