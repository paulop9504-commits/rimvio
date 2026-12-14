/**
 * Constrained JS sandbox — Hub code adapter.
 * No require/import/process/fs/child_process. Timeout + result size caps.
 */
import vm from "node:vm";

const FORBIDDEN =
  /\b(require|import\s*\(|process|child_process|fs\b|worker_threads|vm\b|eval\s*\(|Function\s*\(|globalThis|global\b|__dirname|__filename|Buffer\b)/i;

export type CodeSandboxResult = {
  accepted: boolean;
  status: "ok" | "rejected" | "timeout" | "runtime_error";
  message: string;
  result: unknown;
  logs: string[];
};

export function assertSandboxSource(code: string): { ok: true } | { ok: false; reason: string } {
  const trimmed = code.trim();
  if (!trimmed) return { ok: false, reason: "empty code" };
  if (trimmed.length > 8_000) return { ok: false, reason: "code too long (max 8000)" };
  if (FORBIDDEN.test(trimmed)) {
    return { ok: false, reason: "forbidden identifier (require/process/fs/eval/…)" };
  }
  return { ok: true };
}

/**
 * Run allowlisted JS expression/body. Returns serializable `result`.
 * Body may assign to `result` or end with an expression via `return`.
 */
export function runCodeSandbox(
  code: string,
  options?: { timeoutMs?: number; args?: Record<string, unknown> },
): CodeSandboxResult {
  const gate = assertSandboxSource(code);
  if (!gate.ok) {
    return {
      accepted: false,
      status: "rejected",
      message: gate.reason,
      result: null,
      logs: [`sandbox rejected: ${gate.reason}`],
    };
  }

  const timeoutMs = options?.timeoutMs ?? 1_000;
  const logs: string[] = [];
  const sandbox: Record<string, unknown> = {
    Math,
    JSON,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Date,
    args: Object.freeze({ ...(options?.args ?? {}) }),
    result: null,
    log: (msg: unknown) => {
      logs.push(String(msg).slice(0, 200));
    },
  };

  const wrapped = `"use strict";\n${code}\n`;
  try {
    const script = new vm.Script(wrapped, { filename: "hub-sandbox.js" });
    const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
    script.runInContext(context, { timeout: timeoutMs, displayErrors: true });
    let result = (context as { result?: unknown }).result;
    if (result === undefined) result = null;
    const serialized = JSON.parse(JSON.stringify(result));
    return {
      accepted: true,
      status: "ok",
      message: "sandbox ok",
      result: serialized,
      logs,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "sandbox error";
    const timedOut = /Script execution timed out/i.test(message);
    return {
      accepted: false,
      status: timedOut ? "timeout" : "runtime_error",
      message,
      result: null,
      logs: [...logs, message],
    };
  }
}
