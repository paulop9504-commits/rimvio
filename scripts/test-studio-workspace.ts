import assert from "node:assert/strict";
import { changedLineCounts, openEditorTab, restoreEditorSession } from "../lib/action-platform/studio-workspace";

const opened = openEditorTab({ tabs: ["a.py", "b.py"], selected: "a.py" }, "c.py");
assert.deepEqual(opened, { tabs: ["c.py", "a.py", "b.py"], selected: "c.py" });
assert.equal(openEditorTab({ tabs: ["a.py"], selected: "a.py" }, "a.py").tabs.length, 1);

const crowded = Array.from({ length: 10 }, (_, index) => `f${index}.py`).reduce(
  (session, path) => openEditorTab(session, path),
  { tabs: [] as string[], selected: "" },
);
assert.equal(crowded.tabs.length, 8);
assert.equal(crowded.selected, "f9.py");

const restored = restoreEditorSession(
  { tabs: ["gone.py", "keep.py", "keep.py"], selected: "missing.py" },
  ["keep.py", "other.py"],
);
assert.deepEqual(restored, { tabs: ["keep.py"], selected: "keep.py" });
assert.deepEqual(changedLineCounts("a\nb\nc", "a\nB\nc\nd"), { removed: 1, added: 2 });
assert.deepEqual(changedLineCounts("same", "same"), { added: 0, removed: 0 });

console.log("studio workspace ok");
