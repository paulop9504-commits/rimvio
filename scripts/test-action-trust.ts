/**
 * Phase 12 — Action Trust & Governance (score ≠ safety certificate).
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createGovernanceRecord,
  creatorReputation,
  detectBreakingSchemaChange,
  distributionAllowed,
  emptyAnalytics,
  openIncident,
  recordExecutionOutcome,
  runFullTrustPipeline,
  saveGovernanceRecord,
  scanActionSecurity,
  transitionGovernance,
} from "../lib/action-platform/action-trust";
import { validateActionManifest } from "../lib/action-platform/validate";
import type { ActionManifest } from "../lib/action-platform/types";

function baseManifest(overrides: Record<string, unknown> = {}): ActionManifest {
  const raw = {
    id: "trust_demo_note",
    name: "Demo note",
    version: "1.0.0",
    description: "샘플 데이터입니다. fixture demo action",
    category: "trust",
    intent: "trust_demo",
    role: "create" as const,
    tags: ["demo", "fixture", "trust"],
    inputSchema: { type: "object" as const, properties: { note: { type: "string" as const } }, required: [] as string[] },
    outputSchema: {
      type: "object" as const,
      properties: {
        fileName: { type: "string" as const },
        rowCount: { type: "number" as const },
        dataMode: { type: "string" as const },
      },
      required: ["fileName", "rowCount", "dataMode"],
    },
    preconditions: ["fixture available"],
    steps: [
      { id: "table", type: "emit_table" as const, fixtureId: "trust_demo", title: "Demo" },
      { id: "file", type: "write_xlsx" as const, from: "table", filename: "trust.xlsx" },
    ],
    effects: ["write fixture xlsx"],
    permissions: [{ id: "local-file", label: "write", scope: "workspace-artifact", risk: "low" as const }],
    runtimeRequirements: { adapter: "fixture" as const, network: false },
    verification: { rules: ["file_exists", "output_schema", "min_rows", "columns"] as const },
    recovery: { strategy: "retry_same_action", maxAttempts: 1 },
    evidence: { required: ["artifact_sha256", "output_schema", "data_mode"] as const },
    dependencies: [],
    metadata: {
      creatorId: "creator-a",
      dataMode: "fixture" as const,
      fixtureReason: "샘플",
      testInput: {},
      minRows: 1,
    },
    ...overrides,
  };
  const parsed = validateActionManifest(raw);
  assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join("; "));
  return parsed.ok ? parsed.manifest : (raw as ActionManifest);
}

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-trust-"));
  process.env.ACTION_PLATFORM_ROOT = root;
  try {
    const manifest = baseManifest();
    let record = createGovernanceRecord({ manifest, implSource: "export async function run(){}" });
    assert.equal(record.identity.stableId, manifest.id);
    assert.equal(record.provenance.licenseVerified, false);

    const blockedScan = scanActionSecurity(
      {
        ...manifest,
        permissions: [{ id: "os.shutdown", label: "shutdown", scope: "os", risk: "critical", destructive: true }],
      },
      "rm -rf /",
    );
    assert.equal(blockedScan.verdict, "BLOCKED");
    assert.equal(blockedScan.blocksDistribution, true);

    record.analytics = recordExecutionOutcome(emptyAnalytics(manifest.id), {
      mock: true,
      success: true,
      ran: true,
    });
    record.analytics = recordExecutionOutcome(record.analytics, {
      mock: false,
      success: true,
      ran: false,
    });
    assert.equal(record.analytics.realSuccesses, 0);
    assert.equal(record.analytics.unverifiedClaimedSuccesses, 1);

    record = runFullTrustPipeline({
      manifest,
      record,
      hasVerificationEvidence: true,
      hasDocs: true,
      harnessCompatible: true,
    });
    assert.equal(record.trust?.safetyCertificate, false);
    assert.ok((record.trust?.score ?? 0) >= 0);
    assert.ok(record.trust?.reasons.some((r) => /NOT a safety certificate/i.test(r)));

    // High trust cannot override security block
    record.security = blockedScan;
    record.trust = { ...record.trust!, score: 95, securityVerdict: "BLOCKED" };
    record = transitionGovernance({
      record,
      next: "IN_REVIEW",
      reason: "submit",
      actor: "admin",
    });
    record = transitionGovernance({
      record,
      next: "APPROVED",
      reason: "quality ok",
      actor: "admin",
    });
    const dist = distributionAllowed(record);
    assert.equal(dist.allow, false);
    assert.match(dist.reason, /security/i);

    // Breaking schema / no overwrite
    const next = {
      ...manifest,
      version: "1.0.0",
      inputSchema: {
        type: "object" as const,
        properties: { note: { type: "string" as const }, force: { type: "boolean" as const } },
        required: ["force"],
      },
    };
    const breaking = detectBreakingSchemaChange(manifest, next);
    assert.equal(breaking.breaking, true);

    // Creator reputation thin history not punished
    const rep = creatorReputation({
      creatorId: "newbie",
      assessments: [{ score: 20 } as never],
      incidents: 0,
    });
    assert.equal(rep.thinHistory, true);
    assert.equal(rep.score, 50);

    // Incident suspend without force-killing in-flight
    const incident = openIncident({
      actionId: manifest.id,
      version: manifest.version,
      scope: "runtime",
      note: "bad output evidence",
      rollbackVersion: "0.9.0",
    });
    assert.equal(incident.preserveInFlight, true);
    record.incidents.push(incident);
    record = transitionGovernance({
      record,
      next: "SUSPENDED",
      reason: "incident",
      actor: "admin",
    });
    assert.equal(distributionAllowed(record).allow, false);

    await saveGovernanceRecord(record);
    console.log("action trust ok — Phase 12");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
