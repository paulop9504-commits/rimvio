/** Never store secrets/PII raw in extracts or logs. */

const SECRET =
  /((?:api[_-]?key|token|secret|password|passwd|authorization|bearer|credential)\s*[=:]\s*)([^\s"'\\]+)/gi;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE = /\b(?:\+?82[-\s]?)?0?\d{1,2}[-\s]?\d{3,4}[-\s]?\d{4}\b/g;
const RR_KR = /\b\d{6}[-\s]?\d{7}\b/g;

export function maskSecretsAndPii(text: string): string {
  return text
    .replace(SECRET, "$1[redacted]")
    .replace(EMAIL, "[redacted-email]")
    .replace(PHONE, "[redacted-phone]")
    .replace(RR_KR, "[redacted-rrn]");
}

export function redactObject(value: unknown): unknown {
  if (typeof value === "string") return maskSecretsAndPii(value);
  if (Array.isArray(value)) return value.map(redactObject);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (/key|token|secret|password|credential/i.test(key)) out[key] = "[redacted]";
      else out[key] = redactObject(nested);
    }
    return out;
  }
  return value;
}
