import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { POST } from "../app/api/platform/studio/projects/[projectId]/edits/route";
import { proposalConflict, proposeEdits } from "../lib/action-platform/coding-agent/edit-proposal";
import { createProject, listProjectFiles, writeProjectFile } from "../lib/action-platform/studio";

const source = "def add(a, b):\n    return a - b\n";

const selected = proposeEdits({
  instruction: "오류 처리를 이렇게 바꿔줘\n```\nreturn a + b\n```",
  files: [{ path: "check.py", contents: source }],
  path: "check.py",
  selection: "return a - b",
});
assert.equal(selected.ok, true);
if (selected.ok) {
  assert.equal(selected.proposals.length, 1);
  assert.match(selected.proposals[0]!.proposed, /return a \+ b/);
  assert.equal(selected.proposals[0]!.base, source);
}

const invented = proposeEdits({
  instruction: "이 함수의 오류 처리를 개선해줘.",
  files: [{ path: "check.py", contents: source }],
  path: "check.py",
  selection: "return a - b",
});
assert.equal(invented.ok, false);

const many = proposeEdits({
  instruction: "파일 `lib.js`\n```js\nexport const n = 1\n```\n파일 `main.js`\n```js\nimport { n } from './lib.js'\nconsole.log(n)\n```",
  files: [],
});
assert.equal(many.ok, true);
if (many.ok) assert.deepEqual(many.proposals.map((item) => item.path).sort(), ["lib.js", "main.js"]);

assert.equal(
  proposalConflict({ created: false, base: "a", currentDraft: "b", disk: "a", savedBase: "a" }),
  "제안을 만든 뒤 편집 내용이 바뀌어 적용하지 않았습니다.",
);

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-edit-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("수정");
    await writeProjectFile(project.id, "check.py", source);
    const propose = await POST(
      new Request("http://local/edits", {
        method: "POST",
        body: JSON.stringify({
          action: "propose",
          instruction: "`check.py`에서 `a - b`를 `a + b`로",
          path: "check.py",
          contents: source,
        }),
      }),
      { params: Promise.resolve({ projectId: project.id }) },
    );
    const proposed = (await propose.json()) as {
      ok: boolean;
      proposals: Array<{ path: string; base: string; proposed: string; savedBase: string; created: boolean; reason: string }>;
    };
    assert.equal(propose.status, 200);
    assert.match(proposed.proposals[0]!.proposed, /a \+ b/);
    const untouched = await listProjectFiles(project.id);
    assert.equal(untouched.find((file) => file.path === "check.py")?.contents, source);

    const applied = await POST(
      new Request("http://local/edits", {
        method: "POST",
        body: JSON.stringify({ action: "apply", ...proposed.proposals[0], currentDraft: source }),
      }),
      { params: Promise.resolve({ projectId: project.id }) },
    );
    assert.equal(applied.status, 200);
    const written = await listProjectFiles(project.id);
    assert.match(written.find((file) => file.path === "check.py")?.contents ?? "", /a \+ b/);

    await writeProjectFile(project.id, "check.py", "changed-later\n");
    const conflict = await POST(
      new Request("http://local/edits", {
        method: "POST",
        body: JSON.stringify({ action: "apply", ...proposed.proposals[0], currentDraft: source }),
      }),
      { params: Promise.resolve({ projectId: project.id }) },
    );
    assert.equal(conflict.status, 409);
    const kept = await listProjectFiles(project.id);
    assert.equal(kept.find((file) => file.path === "check.py")?.contents, "changed-later\n");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio edit proposal ok");
}

void main();
