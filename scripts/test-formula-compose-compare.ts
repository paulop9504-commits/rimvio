import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runProductAgent } from "../lib/action-platform/agent";
import { seedFinancialCompareDemo } from "../lib/data-pool/seed";
import { composeArtifactPath, readFormulaEvidence } from "../lib/formula-pool/evidence";
import { syncFormulaPassports } from "../lib/formula-pool";
import { seedMvpResourceCatalog } from "../lib/resource-pools";

const UTTERANCE =
  "삼성전자와 SK하이닉스의 ROE, PER, 영업이익률을 비교해서 엑셀로 만들어 줘";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-compose-"));
  process.env.DATA_POOL_ROOT = path.join(root, "data-pool");
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "action-platform");

  try {
    await syncFormulaPassports();
    await seedMvpResourceCatalog();
    await seedFinancialCompareDemo();

    const run = await runProductAgent(UTTERANCE, "tester");
    assert.equal(run.status, "succeeded", run.message);
    assert.ok(run.resourceCompose?.composeId);
    assert.equal(run.artifacts.length, 1);
    assert.ok(run.resourceCompose!.formulaEvidenceIds.length >= 6);

    const bytes = await readFile(composeArtifactPath(run.resourceCompose!.composeId));
    assert.ok(bytes[0] === 0x50 && bytes[1] === 0x4b, "xlsx zip signature");

    for (const evidenceId of run.resourceCompose!.formulaEvidenceIds) {
      const evidence = await readFormulaEvidence(evidenceId);
      assert.ok(evidence?.verified, evidenceId);
      assert.ok(evidence!.inputVersions.length > 0);
    }

    const samsungRoe = run.message.match(/Samsung Electronics · ROE=([\d.]+)%/);
    const skRoe = run.message.match(/SK hynix · ROE=([\d.]+)%/);
    assert.ok(samsungRoe);
    assert.ok(skRoe);
    assert.notEqual(samsungRoe![1], skRoe![1]);

    console.log("test-formula-compose-compare: ok");
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.DATA_POOL_ROOT;
    delete process.env.ACTION_PLATFORM_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});