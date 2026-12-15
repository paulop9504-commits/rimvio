/**
 * Validate drafted/generated Actions before Trusted registration.
 */
import { guidelineIssues } from "@/lib/action-platform/guideline";
import { validateActionManifest } from "@/lib/action-platform/validate";
import { executeAction } from "@/lib/action-platform/runtime";
import { registerActionHandler, getActionHandler } from "@/lib/action-platform/runtime-handlers";
import type { ActionManifest } from "@/lib/action-platform/types";
import type { ActionTrustLevel } from "@/lib/action-platform/capability-acquisition/types";
import { createPdfMergeHandler } from "@/lib/action-platform/capability-acquisition/pdf-merge-handler";

export type AcquiredValidation = {
  schemaOk: boolean;
  guidelineOk: boolean;
  functionalOk: boolean;
  securityOk: boolean;
  detail: string;
  trustLevel: ActionTrustLevel;
};

export async function validateAcquiredAction(
  manifest: ActionManifest,
  options?: { runFunctional?: boolean },
): Promise<AcquiredValidation> {
  const parsed = validateActionManifest(manifest);
  const schemaOk = parsed.ok;
  const issues = guidelineIssues(manifest);
  const guidelineOk = issues.length === 0;

  // Security: generated Actions must stay allowlisted adapters, no free shell
  const securityOk =
    manifest.runtimeRequirements.adapter !== undefined &&
    !["browser"].includes(manifest.runtimeRequirements.adapter) &&
    !manifest.permissions.some((p) => p.destructive && !p.requiresConfirmation) &&
    manifest.verification.rules.includes("runtime_accepted") &&
    manifest.verification.rules.includes("output_schema");

  let functionalOk = false;
  let funcDetail = "functional skipped";
  if (options?.runFunctional !== false && schemaOk && guidelineOk && securityOk) {
    // Ensure handler for pdf merge drafts
    if (manifest.intent === "pdf_merge" && !getActionHandler(manifest.id)) {
      registerActionHandler(manifest.id, createPdfMergeHandler());
    }
    try {
      const exe = await executeAction(manifest, manifest.metadata.testInput ?? {}, {
        actorId: "capability-acquisition",
        recordUsage: false,
        dryRun: true,
      });
      // dry-run may still verify runtime_accepted for dry paths
      functionalOk = exe.output.accepted === true || exe.verified === true;
      if (!functionalOk && exe.output.dryRun === true && exe.output.accepted !== false) {
        const fix = await executeAction(
          manifest,
          { ...(manifest.metadata.testInput ?? {}), fixture: true },
          { actorId: "capability-acquisition", recordUsage: false, dryRun: false },
        );
        functionalOk = fix.verified === true || fix.output.accepted === true;
        funcDetail = functionalOk
          ? `fixture functional ok evidence=${fix.evidenceId}`
          : `fixture failed: ${fix.failureReason ?? "unverified"}`;
      } else {
        funcDetail = functionalOk
          ? `functional ok evidence=${exe.evidenceId}`
          : `functional failed: ${exe.failureReason ?? "unverified"}`;
      }
    } catch (error) {
      functionalOk = false;
      funcDetail = error instanceof Error ? error.message : "functional error";
    }
  }

  let trustLevel: ActionTrustLevel = "draft";
  if (schemaOk) trustLevel = "generated";
  if (schemaOk && guidelineOk && securityOk) trustLevel = "generated";
  if (schemaOk && guidelineOk && securityOk && functionalOk) trustLevel = "tested";
  // verified/trusted require explicit publish approval — never auto

  const detail = [
    schemaOk ? "schema ok" : `schema: ${parsed.ok ? "" : parsed.errors.join("; ")}`,
    guidelineOk ? "guideline ok" : `guideline: ${issues.join("; ")}`,
    securityOk ? "security ok" : "security failed",
    funcDetail,
  ].join(" · ");

  return { schemaOk, guidelineOk, functionalOk, securityOk, detail, trustLevel };
}
