import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { uploadPackage, parsePackage } from "../lib/data-pool/workspace/pipeline";
import {
  approveMapping,
  runSchemaValidation,
  saveDraftMapping,
  suggestMapping,
} from "../lib/data-pool/workspace/schema-mapper-pipeline";
import { suggestMappingsForHeaders } from "../lib/data-pool/workspace/schema-mapper";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-schema-"));
  process.env.DATA_POOL_ROOT = root;

  const csv = "분기,매출액(억원),영업이익(억원),ROE(%)\n2026-Q3,100,10,8.5\n";
  const csvPath = path.join(root, "fin.csv");
  await writeFile(csvPath, csv);

  try {
    const bytes = Buffer.from(csv);
    const pkg = await uploadPackage({
      ownerId: "e2e",
      fileName: "Samsung_Financial.csv",
      contentType: "text/csv",
      bytes,
      license: "CC0",
      sourceLabel: "demo",
    });
    const parsed = await parsePackage(pkg.id);
    assert.ok(parsed.schemaMapper);
    assert.equal(parsed.schemaMapper?.autoMappingStatus, "suggested");

    const suggested = suggestMappingsForHeaders(["매출액(억원)", "영업이익(억원)", "ROE(%)"]);
    assert.equal(suggested[0]?.standardFieldId, "revenue");
    assert.ok(suggested[0]?.confidence && suggested[0].confidence >= 80);

    await saveDraftMapping(pkg.id, {
      draftRows: parsed.schemaMapper!.draftRows,
      actorId: "e2e",
    });
    await suggestMapping(pkg.id, { mode: "refresh_ai", preserveManual: true, actorId: "e2e" });
    const validated = await runSchemaValidation(pkg.id);
    assert.ok(validated.validation);
    assert.ok(["pass", "fail"].includes(validated.validation!.status));

    const approved = await approveMapping(pkg.id, { approved: true, actorId: "e2e" });
    assert.equal(approved.schemaMapper?.autoMappingStatus, "approved");
    assert.ok(approved.columnMapping && Object.keys(approved.columnMapping).length > 0);

    console.log("test-schema-mapper-e2e: ok");
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});