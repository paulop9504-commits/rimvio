/** Editor language comes from the extension. The runner is chosen separately. */

export type StudioRunner = "python" | "javascript" | "action" | "none";

export type StudioFileLanguage = {
  language: string;
  label: string;
  runner: StudioRunner;
};

const BY_EXTENSION: Record<string, StudioFileLanguage> = {
  py: { language: "python", label: "Python", runner: "python" },
  js: { language: "javascript", label: "JavaScript", runner: "javascript" },
  jsx: { language: "javascript", label: "JavaScript", runner: "javascript" },
  ts: { language: "typescript", label: "TypeScript", runner: "none" },
  tsx: { language: "typescript", label: "TypeScript", runner: "none" },
  json: { language: "json", label: "JSON", runner: "none" },
  md: { language: "markdown", label: "Markdown", runner: "none" },
  css: { language: "css", label: "CSS", runner: "none" },
  html: { language: "html", label: "HTML", runner: "none" },
};

export function studioFileLanguage(filePath: string): StudioFileLanguage {
  const base = filePath.replaceAll("\\", "/").split("/").pop() ?? filePath;
  if (base === "action.json") return { language: "json", label: "JSON", runner: "action" };
  const extension = base.includes(".") ? (base.split(".").pop() ?? "").toLowerCase() : "";
  return BY_EXTENSION[extension] ?? { language: "plaintext", label: "Text", runner: "none" };
}
