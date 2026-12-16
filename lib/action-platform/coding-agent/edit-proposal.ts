/**
 * Editor proposals. They describe a change and do not write the project.
 * The text comes from an explicit code block, a unique patch, or the
 * existing deterministic plan. Missing code is not invented.
 */
import { planAutonomousCoding } from "@/lib/action-platform/coding-agent/autonomous";
import { integrateMultiFile, planMultiFileDevelopment } from "@/lib/action-platform/coding-agent/multi-file";

export type EditProposal = {
  path: string;
  base: string;
  proposed: string;
  reason: string;
  created: boolean;
};

type ProjectFile = { path: string; contents: string };

const FENCE = /```([^\n`]*)\r?\n([\s\S]*?)```/g;

function selectionBody(instruction: string): string | null {
  const matches = [...instruction.matchAll(FENCE)];
  if (matches.length !== 1) return null;
  const info = (matches[0]?.[1] ?? "").trim();
  if (/\.[A-Za-z0-9]+/.test(info)) return null;
  const body = (matches[0]?.[2] ?? "").replace(/\s+$/, "");
  return body ? body : null;
}

function replaceOnce(contents: string, find: string, replace: string): string | null {
  if (!find) return null;
  const count = contents.split(find).length - 1;
  if (count !== 1) return null;
  return contents.replace(find, replace);
}

export function proposeEdits(input: {
  instruction: string;
  files: ProjectFile[];
  path?: string;
  selection?: string;
}): { ok: true; proposals: EditProposal[] } | { ok: false; message: string } {
  const original = new Map(input.files.map((file) => [file.path, file.contents]));
  const next = new Map(original);
  const reasons = new Map<string, string>();
  const selectedBody = input.path && input.selection?.trim() ? selectionBody(input.instruction) : null;
  if (selectedBody && input.path && input.selection) {
    const current = next.get(input.path);
    if (current === undefined) return { ok: false, message: `${input.path} 파일이 없습니다.` };
    const patched = replaceOnce(current, input.selection, selectedBody);
    if (patched === null) return { ok: false, message: "선택한 코드가 파일 안에서 한 곳일 때만 제안합니다." };
    next.set(input.path, patched);
    reasons.set(input.path, "선택한 범위를 요청한 코드로 바꿉니다.");
  }
  const plan = selectedBody ? null : planAutonomousCoding(input.instruction, input.files);
  const planned = plan?.filter((step) => step.kind === "write" || step.kind === "patch") ?? [];
  const failure = plan?.find((step) => step.kind === "fail");

  if (selectedBody) {
    /* selection already applied */
  } else if (planned.length > 0) {
    for (const step of planned) {
      if (step.kind === "write") {
        next.set(step.path, step.contents);
        reasons.set(step.path, original.has(step.path) ? "파일 전체를 요청한 코드로 바꿉니다." : "새 파일을 제안합니다.");
        continue;
      }
      const current = next.get(step.path);
      if (current === undefined) return { ok: false, message: `${step.path} 파일이 없습니다.` };
      const patched = replaceOnce(current, step.find, step.replace);
      if (patched === null) return { ok: false, message: "파일 안에서 한 번만 있는 문장만 바꿉니다." };
      next.set(step.path, patched);
      reasons.set(step.path, "요청한 문장 한 곳을 바꿉니다.");
    }
  } else if (failure && failure.kind === "fail") {
    return { ok: false, message: failure.message };
  } else if (input.selection?.trim()) {
    return {
      ok: false,
      message: "선택한 코드를 바꾸려면 바꿀 코드를 블록으로 적어 주세요. 없는 코드는 만들지 않습니다.",
    };
  } else {
    const multi = planMultiFileDevelopment(input.instruction, input.files);
    if (multi?.ok) {
      const integrated = integrateMultiFile(new Map(next), multi.plan.groups);
      if (integrated.conflict) return { ok: false, message: integrated.conflict.message };
      for (const group of multi.plan.groups) {
        const proposed = integrated.files.get(group.path);
        if (proposed === undefined) continue;
        next.set(group.path, proposed);
        reasons.set(group.path, group.reason);
      }
    } else if (multi && !multi.ok) {
      return { ok: false, message: multi.message };
    } else {
      return {
        ok: false,
        message: "코드 블록이나 바꿀 문장이 있어야 제안할 수 있습니다. 없는 코드는 만들지 않습니다.",
      };
    }
  }

  const proposals: EditProposal[] = [];
  for (const [path, proposed] of next) {
    const base = original.get(path);
    if (base === proposed) continue;
    proposals.push({
      path,
      base: base ?? "",
      proposed,
      reason: reasons.get(path) ?? "수정을 제안합니다.",
      created: base === undefined,
    });
  }
  if (!proposals.length) return { ok: false, message: "바꿀 내용이 없습니다." };
  return { ok: true, proposals };
}

export function proposalConflict(input: {
  created: boolean;
  base: string;
  currentDraft: string | null;
  disk: string | null;
  savedBase: string;
}): string | null {
  if (input.currentDraft !== null && input.currentDraft !== input.base) {
    return "제안을 만든 뒤 편집 내용이 바뀌어 적용하지 않았습니다.";
  }
  if (input.created) {
    return input.disk === null ? null : "같은 이름의 파일이 이미 있어 적용하지 않았습니다.";
  }
  if ((input.disk ?? "") !== input.savedBase) return "저장소의 파일이 제안 이후 바뀌어 적용하지 않았습니다.";
  return null;
}
