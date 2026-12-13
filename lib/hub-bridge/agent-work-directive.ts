/**
 * Consumer — resolve directive from Hub release package (preview / planner only).
 */

import type { ReleasePackage } from "@/lib/hub-bridge/contracts/release-package";

export const AGENT_WORK_DIRECTIVE_SPEC = "rimvio.agent-work-directive.v1" as const;

export type WorkDirectiveSummary = {
  readonly specVersion: string;
  readonly domainId: string;
  readonly elementCount: number;
  readonly hasMission: boolean;
  readonly missionLine: string | null;
};

export function summarizeReleaseDirective(pkg: ReleasePackage): WorkDirectiveSummary | null {
  const directive = pkg.agentWorkDirective as
    | {
        specVersion: string;
        readModel: { teachingGoal: string | null; elements: unknown[] };
        blocks: readonly { section: string; lines: readonly string[] }[];
      }
    | undefined;
  if (!directive) return null;
  const mission = directive.blocks.find((b) => b.section === "mission");
  const missionLine = mission?.lines[0] ?? directive.readModel.teachingGoal;
  return {
    specVersion: directive.specVersion,
    domainId: pkg.domainId,
    elementCount: directive.readModel.elements.length,
    hasMission: Boolean(directive.readModel.teachingGoal),
    missionLine: missionLine ?? null,
  };
}
