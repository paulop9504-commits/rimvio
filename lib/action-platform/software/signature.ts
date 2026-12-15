/**
 * Authenticode check. Default does not spawn PowerShell.
 * A matching SHA-256 is not a publisher certificate.
 */
export type AuthenticodeStatus = "signed" | "unsigned" | "mismatch" | "unavailable" | "not_checked";

export type AuthenticodeResult = {
  status: AuthenticodeStatus;
  publisher: string | null;
  detail: string;
};

export async function verifyAuthenticode(input: {
  filePath: string | null;
  expectedPublisher?: string | null;
  allowLiveCheck?: boolean;
  check?: (filePath: string) => Promise<{ status: string; publisher: string | null; detail: string }>;
}): Promise<AuthenticodeResult> {
  if (!input.filePath) {
    return { status: "not_checked", publisher: null, detail: "no file" };
  }
  if (!input.check && input.allowLiveCheck !== true) {
    return {
      status: "not_checked",
      publisher: null,
      detail: "Authenticode not run — unsigned is not treated as safe, and hash match is not publisher trust",
    };
  }
  if (!input.check) {
    return {
      status: "unavailable",
      publisher: null,
      detail: "live Authenticode checker is not bundled; pass check() or leave not_checked",
    };
  }
  const raw = await input.check(input.filePath);
  const publisher = raw.publisher;
  const signed = /valid|signed/i.test(raw.status) && !/notsigned|unsigned|hashmismatch/i.test(raw.status);
  if (!signed) {
    return {
      status: /notsigned|unsigned/i.test(raw.status) ? "unsigned" : "unavailable",
      publisher,
      detail: raw.detail || raw.status,
    };
  }
  if (
    input.expectedPublisher &&
    publisher &&
    !publisher.toLowerCase().includes(input.expectedPublisher.toLowerCase().slice(0, 8))
  ) {
    return {
      status: "mismatch",
      publisher,
      detail: `signature publisher "${publisher}" does not match catalog "${input.expectedPublisher}"`,
    };
  }
  return { status: "signed", publisher, detail: raw.detail || "signature valid" };
}
