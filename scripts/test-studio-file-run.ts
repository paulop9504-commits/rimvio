import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { studioFileLanguage } from "../lib/action-platform/studio-file-language";
import { runStudioFile } from "../lib/action-platform/studio-file-run";
import { createProject, writeProjectFile } from "../lib/action-platform/studio";

assert.equal(studioFileLanguage("analysis.py").language, "python");
assert.equal(studioFileLanguage("analysis.py").runner, "python");
assert.equal(studioFileLanguage("handler.ts").language, "typescript");
assert.equal(studioFileLanguage("handler.ts").runner, "none");
assert.equal(studioFileLanguage("action.json").runner, "action");
assert.equal(studioFileLanguage("calc.js").runner, "javascript");

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-studio-run-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const project = await createProject("매출 분석");
    await writeProjectFile(project.id, "analysis.py", "print(3 + 1)\n");
    await writeProjectFile(project.id, "handler.ts", "export const actionId = 'x';\n");
    await writeProjectFile(project.id, "calc.js", "result = 4\n");

    const editor = await runStudioFile(project.id, "handler.ts");
    assert.equal(editor.status, "editor_only");
    assert.equal(editor.command, null);

    const javascript = await runStudioFile(project.id, "calc.js");
    assert.equal(javascript.status, "ok");
    assert.match(javascript.stdout, /4/);

    const python = await runStudioFile(project.id, "analysis.py");
    if (python.status === "missing_runtime") {
      assert.match(python.message, /Python/);
    } else {
      assert.equal(python.status, "ok", python.stderr);
      assert.match(python.command ?? "", /analysis\.py/);
      assert.match(python.stdout, /4/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  console.log("studio file run ok");
}

void main();
