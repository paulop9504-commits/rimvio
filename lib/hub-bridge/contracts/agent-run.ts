/** Mirrors @rimvio/shared AgentRunRequest / AgentRunResult. */

import type { HubBridgeBody } from "@/lib/hub-bridge/contracts/api-body";

export type AgentRunRequest = {
  readonly utterance: string;
  readonly releasePackageId?: string;
  readonly sourceTestExecutionId?: string;
  readonly domainId?: string;
};

export type AgentRunResult = {
  readonly runId: string;
  readonly executionId: string;
  readonly status: string;
  readonly stage: string;
  readonly knowledgeExecutionId?: string;
  readonly linkedTestExecutionId?: string;
  readonly domainId?: string;
  readonly compareRows?: readonly {
    readonly productId: string;
    readonly title: string;
    readonly priceKrw: number;
    readonly volumeLabel: string;
    readonly shippingFeeKrw: number | null;
    readonly score: number;
    readonly rationale: string;
  }[];
  readonly evidenceUrls?: readonly string[];
  readonly needsHumanApproval?: boolean;
  readonly humanApprovalReason?: string;
};

export type AgentRunApiBody = HubBridgeBody<AgentRunResult>;
