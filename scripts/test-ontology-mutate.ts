import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { MANUFACTURING_ONTOLOGY } from "../lib/ontology-pool/builtins";
import {
  createBlankEntity,
  createBlankRelation,
  deleteOntologyEntity,
  deleteOntologyRelation,
  moveOntologyEntity,
  upsertOntologyEntity,
  upsertOntologyRelation,
} from "../lib/ontology-pool/mutate";
import { putOntology, getOntology } from "../lib/ontology-pool/store";
import { validateOntology } from "../lib/ontology-pool/validate";
import { publishOntologyToHub } from "../lib/ontology-pool/publish";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-onto-mut-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");

  try {
    let def = structuredClone(MANUFACTURING_ONTOLOGY);
    const entity = createBlankEntity("테스트라인", { x: 120, y: 80 });
    def = upsertOntologyEntity(def, entity);
    assert.ok(def.entities.some((row) => row.id === entity.id));
    assert.equal(def.validation, undefined);

    def = moveOntologyEntity(def, entity.id, { x: 200, y: 150 });
    assert.deepEqual(def.entities.find((row) => row.id === entity.id)?.position, { x: 200, y: 150 });

    const factory = def.entities.find((row) => row.id === "factory");
    assert.ok(factory);
    const rel = createBlankRelation({
      fromEntityId: "factory",
      toEntityId: entity.id,
      label: "owns_test",
      kind: "owns",
    });
    def = upsertOntologyRelation(def, rel);
    assert.ok(def.relations.some((row) => row.id === rel.id));

    assert.throws(() =>
      upsertOntologyRelation(def, createBlankRelation({ fromEntityId: "factory", toEntityId: "missing", label: "x" })),
    );

    def = deleteOntologyRelation(def, rel.id);
    assert.ok(!def.relations.some((row) => row.id === rel.id));

    def = upsertOntologyRelation(
      def,
      createBlankRelation({ fromEntityId: "factory", toEntityId: entity.id, label: "owns_test", kind: "owns" }),
    );
    const beforeDelete = def.relations.length;
    def = deleteOntologyEntity(def, entity.id);
    assert.ok(!def.entities.some((row) => row.id === entity.id));
    assert.ok(def.relations.length < beforeDelete);

    await putOntology(def);
    const loaded = await getOntology(def.id);
    assert.ok(loaded);
    assert.equal(loaded!.entities.length, def.entities.length);

    const validation = validateOntology(loaded!);
    loaded!.validation = validation;
    assert.equal(validation.status, "pass");
    await putOntology(loaded!);
    const published = await publishOntologyToHub(loaded!, { approved: true, actorId: "test" });
    assert.ok(published.publishedResourceId);

    console.log("test-ontology-mutate: ok");
  } finally {
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
