export type NetworkErrorCode =
  | "bad_request"
  | "unauthenticated"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "immutable"
  | "invalid_transition"
  | "validation_failed"
  | "license_invalid"
  | "approval_required"
  | "provider_not_connected"
  | "security_blocked";

const STATUS: Record<NetworkErrorCode, number> = {
  bad_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  immutable: 409,
  invalid_transition: 409,
  validation_failed: 422,
  license_invalid: 403,
  approval_required: 402,
  provider_not_connected: 503,
  security_blocked: 403,
};

export class NetworkError extends Error {
  readonly status: number;

  constructor(
    readonly code: NetworkErrorCode,
    message: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "NetworkError";
    this.status = STATUS[code];
  }
}

export function isNetworkError(error: unknown): error is NetworkError {
  return error instanceof NetworkError;
}
