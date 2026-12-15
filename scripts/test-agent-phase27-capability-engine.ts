/**
 * Phase 2.7 — acquisition decisions stay on the existing resolver.
 * Template contract checks only. vm sandbox is not an OS sandbox.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { detectCapabilityGap } from "../lib/action-platform/capability-acquisition/gap";
import { resolveCapabilityAcquisition } from "../lib/action-platform/capability-acquisition/resolve";
import {
  buildSpecification,
  decideAcquisition,
  evaluateCandidate,
  planCapabilityAcquisition,
  repairCandidate,
  SAFE_CONTRACT_SOURCE,
  scanGeneratedSource,
  selectForReuse,
} from "../lib/action-platform/capability-acquisition/engine";
import { installCapabilityResolveHubPackage } from "../lib/action-platform/hub-packages/capability-resolve";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), "rimvio-p27-"));
  const prev = process.env.ACTION_PLATFORM_ROOT;
  process.env.ACTION_PLATFORM_ROOT = root;
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  process.env.RIMVIO_OS_PLATFORM = "windows";
  const started = Date.now();
  try {
    const pdfGap = detectCapabilityGap("PDF 여러 개를 합쳐줘", []);
    assert.equal(decideAcquisition(pdfGap), "GENERATE_NEW_ACTION");
    assert.equal(planCapabilityAcquisition(pdfGap).acquisitionAllowed, true);
    const pdfSpec = buildSpecification(pdfGap);
    assert.equal(pdfSpec.valid, true);
    assert.equal(pdfSpec.reuseActionId, null);

    const csvGap = detectCapabilityGap("CSV 파일들을 병합해서 엑셀로 만들어줘", []);
    assert.equal(decideAcquisition(csvGap), "REUSE_EXISTING_ACTION");
    assert.equal(buildSpecification(csvGap).reuseActionId, "data.csv-merge-xlsx");
    assert.equal(planCapabilityAcquisition(csvGap).acquisitionAllowed, false);

    const paintGap = detectCapabilityGap("그림판에 로켓을 그려줘", []);
    assert.equal(decideAcquisition(paintGap), "REUSE_EXISTING_ACTION");
    assert.equal(buildSpecification(paintGap).reuseActionId, "desktop.paint-draw");

    const vague = detectCapabilityGap("여러 문서에서 데이터를 추출해서 보고서로 만들어줘", []);
    assert.equal(decideAcquisition(vague), "REQUEST_USER_INPUT");
    assert.equal(buildSpecification(vague).valid, false);

    const unsafe = scanGeneratedSource("require('child_process').exec('powershell')");
    assert.equal(unsafe.ok, false);
    const repairedUnsafe = repairCandidate({ source: "require('fs')", failure: "security forbidden" });
    assert.equal(repairedUnsafe.attempts, 0);
    assert.equal(repairedUnsafe.reason, "security_failure_not_repaired");
    assert.equal(repairedUnsafe.versions[0]!.version, "0.1.0");

    const weak = "result = { accepted: true };";
    const repaired = repairCandidate({ source: weak, failure: "count mismatch" });
    assert.equal(repaired.attempts >= 1, true);
    assert.equal(repaired.versions[0]!.version, "0.1.0");
    assert.notEqual(repaired.versions.at(-1)!.sourceHash, repaired.versions[0]!.sourceHash);
    const after = evaluateCandidate(repaired.finalSource);
    assert.equal(after.independentCheck, true);
    assert.equal(after.sandboxIsolation, "vm_only");
    assert.notEqual(after.verificationLevel, "REAL_ENVIRONMENT_VERIFIED");

    const safe = evaluateCandidate(SAFE_CONTRACT_SOURCE);
    assert.equal(safe.verificationLevel, "SANDBOX_VERIFIED");
    assert.equal(safe.securityRisk, "low");
    assert.ok(safe.qualityScore >= 60);
    assert.equal(safe.registration, "REVIEW_REQUIRED");

    const reuse = selectForReuse({
      existingActionId: "data.csv-merge-xlsx",
      generatedTrust: "verified",
      generatedRisk: "low",
      qualityScore: 90,
    });
    assert.equal(reuse.actionId, "data.csv-merge-xlsx");

    await installCapabilityResolveHubPackage();
    const dry = await resolveCapabilityAcquisition("PDF 여러 개를 합쳐줘", { dryRun: true });
    assert.equal(dry.engine?.decision, "GENERATE_NEW_ACTION");
    assert.equal(dry.acquisition, null);
    assert.equal(dry.userTaskCompleted, false);

    const created = await resolveCapabilityAcquisition("PDF 여러 개를 합쳐줘", {
      dryRun: false,
      approveActionCreate: true,
      approvePublish: true,
      allowUntrustedSandbox: true,
    });
    assert.equal(created.accepted, true, created.message);
    assert.equal(created.acquisition?.published, true);
    assert.equal(created.userTaskCompleted, false);
    assert.notEqual(created.engine?.verificationLevel, "REAL_ENVIRONMENT_VERIFIED");
    assert.equal(created.engine?.securityRisk, "low");
    assert.ok(created.engine?.registrationState === "PUBLISHED" || created.engine?.registrationState === "APPROVED");

    console.log("test-agent-phase27-capability-engine: ok");
    console.log(
      JSON.stringify({
        reuseBeforeGenerate: true,
        templateOnly: true,
        vmSandboxNotOs: true,
        repairKeepsParent: true,
        securityNotRepaired: true,
        realEnvironmentVerified: false,
        elapsedMs: Date.now() - started,
      }),
    );
  } finally {
    clearActionHandlers();
    await rm(root, { recursive: true, force: true });
    if (prev === undefined) delete process.env.ACTION_PLATFORM_ROOT;
    else process.env.ACTION_PLATFORM_ROOT = prev;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
