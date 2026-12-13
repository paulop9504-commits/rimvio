import type { ResourcePoolKind, ResourceVerificationStatus } from "@/lib/resource-pools/types";

/** Hub Create Resource types — maps to Pool kind + Agent consume mode. */
export type UnifiedResourceType =
  | "action"
  | "tool"
  | "agent"
  | "product"
  | "service"
  | "data"
  | "knowledge";

export type UnifiedLifecycle =
  | "draft"
  | "configure"
  | "validated"
  | "preview"
  | "published"
  | "archived";

export type UnifiedVisibility = "private" | "unlisted" | "public";

export type AgentConsumeMode =
  | "invoke"
  | "query"
  | "reference"
  | "recommend"
  | "inquire"
  | "delegate";

export type UnifiedValidation = {
  status: "pass" | "fail" | "warn";
  checks: Array<{ rule: string; passed: boolean; detail: string }>;
  at: string;
};

export type ProductPayload = {
  title: string;
  priceKrw: number | null;
  currency: "KRW";
  category: string;
  condition: string;
  stock: number | null;
  imageUrls: string[];
  tradeMode: "shipping" | "meetup" | "either";
  description: string;
};

export type ServicePayload = {
  title: string;
  scope: string;
  priceKrw: number | null;
  priceNote: string;
  portfolioUrls: string[];
  scheduleNote: string;
  inquiryEnabled: boolean;
  orderEnabled: boolean;
};

export type KnowledgePayload = {
  title: string;
  body: string;
  source: string;
  metadata: Record<string, string>;
};

export type AgentAppPayload = {
  title: string;
  instructions: string;
  connectedToolIds: string[];
  runtime: "not_shipped";
};

export type StudioLinkPayload = {
  studioProjectId: string | null;
  workspaceTab: "action" | "data" | "schema" | "formula";
};

export type UnifiedPayload =
  | { kind: "product"; product: ProductPayload }
  | { kind: "service"; service: ServicePayload }
  | { kind: "knowledge"; knowledge: KnowledgePayload }
  | { kind: "agent"; agent: AgentAppPayload }
  | { kind: "studio"; studio: StudioLinkPayload };

export type UnifiedResourceRecord = {
  resourceId: string;
  creatorId: string;
  resourceType: UnifiedResourceType;
  title: string;
  description: string;
  status: UnifiedLifecycle;
  visibility: UnifiedVisibility;
  version: string;
  createdAt: string;
  updatedAt: string;
  validation: UnifiedValidation | null;
  publishedPoolRef: { pool: ResourcePoolKind; id: string; version: string } | null;
  payload: UnifiedPayload;
  usageCount: number;
};

export const UNIFIED_LIFECYCLE: UnifiedLifecycle[] = [
  "draft",
  "configure",
  "validated",
  "preview",
  "published",
  "archived",
];

export const CREATE_RESOURCE_OPTIONS: Array<{
  type: UnifiedResourceType;
  label: string;
  description: string;
  workspace: "studio" | "form" | "stub";
}> = [
  { type: "action", label: "Action / Tool", description: "Studio 코드 · 테스트 · 검증", workspace: "studio" },
  { type: "tool", label: "Tool", description: "Studio 도구 패키지", workspace: "studio" },
  { type: "agent", label: "Agent / Application", description: "지침 · 도구 연결 (런타임 미배포)", workspace: "stub" },
  { type: "product", label: "Product", description: "상품 이미지 · 가격 · 거래", workspace: "form" },
  { type: "service", label: "Service", description: "서비스 범위 · 문의 · 주문 설정", workspace: "form" },
  { type: "data", label: "Data", description: "업로드 · Schema Mapper · Canonical", workspace: "studio" },
  { type: "knowledge", label: "Knowledge", description: "문서 · 출처 · 검증", workspace: "form" },
];

export function poolForType(type: UnifiedResourceType): ResourcePoolKind {
  if (type === "action" || type === "tool") return "tool";
  if (type === "agent") return "agent";
  if (type === "product") return "product";
  if (type === "service") return "service";
  if (type === "data") return "data";
  return "knowledge";
}

export function consumeModeForType(type: UnifiedResourceType): AgentConsumeMode {
  if (type === "action" || type === "tool") return "invoke";
  if (type === "data") return "query";
  if (type === "knowledge") return "reference";
  if (type === "product") return "recommend";
  if (type === "service") return "inquire";
  return "delegate";
}

export function defaultPayload(type: UnifiedResourceType): UnifiedPayload {
  if (type === "product") {
    return {
      kind: "product",
      product: {
        title: "",
        priceKrw: null,
        currency: "KRW",
        category: "",
        condition: "",
        stock: null,
        imageUrls: [],
        tradeMode: "either",
        description: "",
      },
    };
  }
  if (type === "service") {
    return {
      kind: "service",
      service: {
        title: "",
        scope: "",
        priceKrw: null,
        priceNote: "",
        portfolioUrls: [],
        scheduleNote: "",
        inquiryEnabled: true,
        orderEnabled: false,
      },
    };
  }
  if (type === "knowledge") {
    return { kind: "knowledge", knowledge: { title: "", body: "", source: "", metadata: {} } };
  }
  if (type === "agent") {
    return {
      kind: "agent",
      agent: { title: "", instructions: "", connectedToolIds: [], runtime: "not_shipped" },
    };
  }
  return {
    kind: "studio",
    studio: {
      studioProjectId: null,
      workspaceTab: type === "data" ? "data" : "action",
    },
  };
}

export const emptyVerification = (status: ResourceVerificationStatus = "unverified"): ResourceVerificationStatus =>
  status;
