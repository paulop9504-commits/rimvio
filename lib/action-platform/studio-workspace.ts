/** Editor session for one Studio project. Paths are project-relative. */

export type StudioEditorSession = {
  tabs: string[];
  selected: string;
};

export function openEditorTab(session: StudioEditorSession, path: string, limit = 8): StudioEditorSession {
  const tabs = [path, ...session.tabs.filter((item) => item !== path)].slice(0, limit);
  return { tabs, selected: path };
}

export function restoreEditorSession(raw: unknown, paths: string[]): StudioEditorSession {
  const record = raw && typeof raw === "object" ? (raw as { tabs?: unknown; selected?: unknown }) : {};
  const listed = Array.isArray(record.tabs)
    ? record.tabs.filter((item): item is string => typeof item === "string" && paths.includes(item))
    : [];
  const unique = [...new Set(listed)].slice(0, 8);
  const selected =
    typeof record.selected === "string" && paths.includes(record.selected) ? record.selected : unique[0] ?? paths[0] ?? "";
  const tabs = selected && !unique.includes(selected) ? [selected, ...unique].slice(0, 8) : unique;
  return { tabs: tabs.length ? tabs : selected ? [selected] : [], selected };
}

export function changedLineCounts(before: string, after: string): { added: number; removed: number } {
  if (before === after) return { added: 0, removed: 0 };
  const left = before.split("\n");
  const right = after.split("\n");
  if (left.length * right.length > 40000) {
    return { added: Math.max(0, right.length - left.length), removed: Math.max(0, left.length - right.length) };
  }
  const row = Array<number>(right.length + 1).fill(0);
  for (let i = 1; i <= left.length; i += 1) {
    let previous = 0;
    for (let j = 1; j <= right.length; j += 1) {
      const current = row[j] ?? 0;
      row[j] = left[i - 1] === right[j - 1] ? previous + 1 : Math.max(row[j] ?? 0, row[j - 1] ?? 0);
      previous = current;
    }
  }
  const common = row[right.length] ?? 0;
  return { removed: left.length - common, added: right.length - common };
}
