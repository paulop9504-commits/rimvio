/** Client-safe ids — no node:fs. Used by graph editors and server stores. */

export function newId(prefix: string): string {
  const bytes =
    typeof globalThis.crypto?.getRandomValues === "function"
      ? globalThis.crypto.getRandomValues(new Uint8Array(6))
      : null;
  const hex = bytes
    ? Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
    : Math.random().toString(16).slice(2, 14).padEnd(12, "0").slice(0, 12);
  return `${prefix}_${hex}`;
}
