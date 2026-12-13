import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MANUFACTURING_ONTOLOGY } from "../lib/ontology-pool/builtins";
import { publishOntologyToHub } from "../lib/ontology-pool/publish";
import { putOntology, getOntology } from "../lib/ontology-pool/store";
import { validateOntology } from "../lib/ontology-pool/validate";
import { highlightForDelayAnalysis, traverseOntology } from "../lib/ontology-pool/traverse";
import { getResource } from "../lib/resource-pools/catalog";
import { syncOntologyPassports } from "../lib/ontology-pool";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-onto-"));
  process.env.ACTION_PLATFORM_ROOT = root;

  try {
    await putOntology(MANUFACTURING_ONTOLOGY);
    const validation = validateOntology(MANUFACTURING_ONTOLOGY);
    assert.equal(validation.status, "pass");

    const walked = traverseOntology(MANUFACTURING_ONTOLOGY, ["machine"], 2);
    assert.ok(walked.entityIds.includes("factory"));
    assert.ok(walked.entityIds.includes("product"));

    const highlight = highlightForDelayAnalysis(MANUFACTURING_ONTOLOGY);
    assert.ok(highlight.relationIds.length >= 2);

    const def = (await getOntology("manufacturing.core"))!;
    def.validation = validation;
    await publishOntologyToHub(def, { approved: true, actorId: "test" });

    await syncOntologyPassports();
    const resource = await getResource("ontology", "manufacturing.core", "1.2.0");
    assert.ok(resource);
    assert.equal(resource?.pool, "ontology");

    console.log("test-ontology-pool: ok");
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});