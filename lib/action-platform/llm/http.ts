import { redactSecrets } from "@/lib/action-platform/llm/secrets";

export class ProviderHttpError extends Error {
  status: number;
  code: string;
  retryable: boolean;

  constructor(message: string, status: number, code: string, retryable: boolean) {
    super(redactSecrets(message));
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export async function providerFetch(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const timeoutMs = init.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    return response;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new ProviderHttpError("Provider timeout", 408, "timeout", true);
    }
    throw new ProviderHttpError(error instanceof Error ? error.message : "network error", 0, "network", true);
  } finally {
    clearTimeout(timer);
  }
}

export function classifyHttpError(status: number, body: string): ProviderHttpError {
  const lower = body.toLowerCase();
  if (status === 401 || status === 403) return new ProviderHttpError("API Key 오류 또는 권한 없음", status, "auth", false);
  if (status === 429) return new ProviderHttpError("Rate limit", status, "rate_limit", true);
  if (status === 408 || status >= 500) return new ProviderHttpError(body.slice(0, 200) || "Provider server error", status, "server", true);
  if (lower.includes("context") || lower.includes("token")) {
    return new ProviderHttpError(body.slice(0, 200) || "Token/context limit", status, "token_limit", false);
  }
  return new ProviderHttpError(body.slice(0, 300) || `HTTP ${status}`, status, "error", false);
}

export function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
}
