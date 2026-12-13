export type HubBridgeErrorCode =
  | "not_implemented"
  | "unauthorized"
  | "validation_error"
  | "backend_error"
  | "hub_unreachable"
  | "ai_error";

export type HubBridgeErrorBody = {
  ok: false;
  code: HubBridgeErrorCode | string;
  message: string;
  stub?: boolean;
  details?: Record<string, unknown>;
};

export type HubBridgeOkBody<T> = {
  ok: true;
  data: T;
};

export type HubBridgeBody<T> = HubBridgeOkBody<T> | HubBridgeErrorBody;

export function isHubBridgeOk<T>(body: HubBridgeBody<T>): body is HubBridgeOkBody<T> {
  return body.ok === true;
}
