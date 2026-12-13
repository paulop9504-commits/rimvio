/**
 * Consumer mirror of Hub Domain Work Package contract.
 * Keep fields in sync with rimvio-agent-and-hub/shared/domain-work-package.ts
 */

export const DOMAIN_WORK_PACKAGE_SPEC = "rimvio.domain-work-package.v1" as const;

export type DomainWorkPackageIngress = {
  readonly releasePackageId: string;
  readonly capabilityId: string;
  readonly domainId: string;
  readonly sourceTestExecutionId?: string | null;
  readonly teachingGoal?: string | null;
};

/** What Main Agent should send to Hub for a certified domain run. */
export function buildHubRunFromWorkPackageIngress(
  ingress: DomainWorkPackageIngress,
  utterance: string,
): {
  readonly utterance: string;
  readonly releasePackageId: string;
  readonly domainId?: string;
  readonly sourceTestExecutionId?: string;
} {
  const text = utterance.trim();
  return {
    utterance: text,
    releasePackageId: ingress.releasePackageId.trim(),
    domainId: ingress.domainId.trim() || undefined,
    sourceTestExecutionId: ingress.sourceTestExecutionId?.trim() || undefined,
  };
}

/** User-facing readiness — maps to Creator gate codes (L1 copy). */
export function domainWorkPackageBlockerKo(code: string): string {
  const map: Record<string, string> = {
    teaching_goal_missing: "도메인 목적을 한 줄로 정해 주세요.",
    no_confirmed_elements: "화면에서 최소 한 요소를 확정해 주세요.",
    no_confirmed_procedures: "8단계 가르침 중 확정된 절차가 필요해요.",
    instruction_not_validated: "Instruction 검증 후 Test Lab으로 가세요.",
    release_not_certified: "Test Lab 통과 후 게시한 패키지로만 실행할 수 있어요.",
  };
  return map[code] ?? "도메인 패키지를 아직 실행할 수 없어요.";
}
