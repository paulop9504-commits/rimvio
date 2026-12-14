/**
 * Phase 2 — schema ranking · file adapter · desktop Hub package · PG dual-write stub.
 */
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseIntent, discoverHubActions, looksLikeInventedActionId } from "../lib/action-platform/discovery";
import { scoreSchemaAgainstIntent } from "../lib/action-platform/discovery-schema";
import { runProductAgent } from "../lib/action-platform/agent";
import { executeAction, authorizeAction } from "../lib/action-platform/runtime";
import { clearActionHandlers } from "../lib/action-platform/runtime-handlers";
import { getExecutableAction } from "../lib/action-platform/registry";
import { DB_ACTION_REGISTRY } from "../lib/action-platform/registry";
import { guidelineIssues } from "../lib/action-platform/guideline";
import { validateActionManifest } from "../lib/action-platform/validate";
import {
  DESKTOP_PAINT_DRAW_ACTION_ID,
  buildDesktopPaintDrawManifest,
  installDesktopPaintDrawHubPackage,
  FILE_WRITE_ACTION_ID,
  buildFileWriteManifest,
  installFileWriteHubPackage,
} from "../lib/action-platform/hub-packages";
import { hubPostgresAvailable, syncActionManifestToPostgres } from "../lib/hub-resource-db/sync";
import { BUILTIN_ACTIONS } from "../lib/action-platform/builtins";

async function main(): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "rimvio-phase2-"));
  process.env.ACTION_PLATFORM_ROOT = path.join(root, "ap");
  process.env.DATA_POOL_ROOT = path.join(root, "dp");
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  clearActionHandlers();

  try {
    // --- Schema ranking ---
    const intentXlsx = parseIntent("삼성전자 주가 엑셀로 만들어줘");
    const stock = BUILTIN_ACTIONS.find((a) => a.id === "research.stock-brief");
    assert.ok(stock);
    const schemaScore = scoreSchemaAgainstIntent(intentXlsx, stock!);
    assert.ok(schemaScore.score > 0, "xlsx intent should schema-fit stock brief");
    assert.ok(schemaScore.reasons.some((r) => r.startsWith("schema_out")));

    // --- File adapter Hub package ---
    const fileManifest = buildFileWriteManifest();
    assert.equal(validateActionManifest(fileManifest).ok, true);
    assert.equal(guidelineIssues(fileManifest).length, 0);
    assert.equal(fileManifest.runtimeRequirements.adapter, "file");
    await installFileWriteHubPackage();
    const fileAction = await getExecutableAction(FILE_WRITE_ACTION_ID);
    assert.ok(fileAction);
    const authFile = authorizeAction(fileAction!, {});
    assert.equal(authFile.ok, true, authFile.reason);
    const fileRun = await executeAction(
      fileAction!,
      { content: "phase2 file adapter hello" },
      { actorId: "test", recordUsage: false },
    );
    assert.equal(fileRun.verified, true, fileRun.failureReason ?? fileRun.status);
    assert.equal(fileRun.output.accepted, true);
    const wsPath = String(fileRun.output.workspacePath ?? "");
    assert.ok(wsPath.includes("workspace"));
    const written = await readFile(wsPath, "utf8");
    assert.match(written, /phase2 file adapter hello/);

    // --- Desktop Interact as Hub package (not Core hardcode) ---
    const desktopManifest = buildDesktopPaintDrawManifest();
    assert.equal(validateActionManifest(desktopManifest).ok, true);
    assert.equal(guidelineIssues(desktopManifest).length, 0);
    await installDesktopPaintDrawHubPackage();

    const agentSource = await readFile(path.join(process.cwd(), "lib/action-platform/agent.ts"), "utf8");
    assert.ok(
      !agentSource.includes(DESKTOP_PAINT_DRAW_ACTION_ID),
      "Core agent must not hardcode desktop.paint-draw id",
    );

    const paintIntent = parseIntent("그림판에 빨간 로켓 그려서 바탕화면에 저장해줘");
    assert.ok(paintIntent.needs.includes("desktop_drawing"));
    for (const need of paintIntent.needs) {
      assert.equal(looksLikeInventedActionId(need), false);
    }

    const hits = await discoverHubActions("그림판에 빨간 로켓 그려서 바탕화면에 저장해줘");
    assert.ok(hits[0], "Discovery should find desktop package");
    assert.equal(hits[0]!.action.id, DESKTOP_PAINT_DRAW_ACTION_ID);
    assert.ok(
      hits[0]!.reasons.some((r) => r.includes("schema") || r.includes("desktop") || r.includes("need:")),
    );

    const paintRun = await runProductAgent("그림판에 빨간 로켓 그려서 바탕화면에 저장해줘", {
      actorId: "test",
      allowActionExecute: true,
      dryRun: true,
    });
    assert.equal(paintRun.status, "succeeded", paintRun.message);
    assert.equal(paintRun.spineEntered, true);
    assert.ok(paintRun.plan.some((p) => p.actionId === DESKTOP_PAINT_DRAW_ACTION_ID));
    assert.equal(paintRun.executions[0]?.verified, true);
    assert.equal(paintRun.executions[0]?.output.dryRun, true);
    assert.ok(String(paintRun.executions[0]?.output.image ?? "").includes("svg"));

    // --- PG dual-write: unavailable stays honest ---
    assert.equal(hubPostgresAvailable(), false);
    assert.equal(DB_ACTION_REGISTRY.dualWrite, true);
    assert.equal(DB_ACTION_REGISTRY.implemented, false);
    const sync = await syncActionManifestToPostgres(desktopManifest, "published");
    assert.equal(sync.ok, false);
    assert.equal(sync.reason, "supabase_unavailable");

    console.log("test-agent-phase2-adapters: ok");
  } finally {
    clearActionHandlers();
    await rm(root, { recursive: true, force: true });
    delete process.env.ACTION_PLATFORM_ROOT;
    delete process.env.DATA_POOL_ROOT;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
