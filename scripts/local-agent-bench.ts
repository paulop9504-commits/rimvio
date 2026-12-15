/**
 * Local agent bench. File registry only — no Vercel and no Supabase.
 *
 *   npm run agent:local -- "반도체 섹터 브리프 엑셀로"
 *   npm run agent:local -- --status wf_plan_id
 *
 * Dry-run is the default. Pass --real or RIMVIO_LOCAL_REAL=1 to open Paint
 * and allow a catalog winget install. That does not bypass UAC.
 */
import path from "node:path";

delete process.env.SUPABASE_SERVICE_ROLE_KEY;
delete process.env.SUPABASE_URL;
delete process.env.NEXT_PUBLIC_SUPABASE_URL;
delete process.env.VERCEL;
delete process.env.VERCEL_ENV;
delete process.env.VERCEL_URL;

const root =
  process.env.ACTION_PLATFORM_ROOT || path.join(process.cwd(), "data", "local-agent");
process.env.ACTION_PLATFORM_ROOT = root;
process.env.RIMVIO_ENV = "local_first";
process.env.ACTION_PLATFORM_INCLUDE_LOCAL_HUB = "1";

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const { applyWorkflowControl } = await import("../lib/resource-composition/workflow-control");
  const statusOp =
    args[0] === "--status" || args[0] === "--evidence"
      ? args[0] === "--evidence"
        ? "evidence"
        : "status"
      : process.env.RIMVIO_LOCAL_BENCH_OP === "evidence"
        ? "evidence"
        : process.env.RIMVIO_LOCAL_BENCH_OP === "status"
          ? "status"
          : "";
  if (statusOp) {
    const op = statusOp;
    const workflowId = (args[0] === "--status" || args[0] === "--evidence" ? args[1] : process.env.RIMVIO_LOCAL_WORKFLOW_ID) ?? "";
    const result = await applyWorkflowControl({ op, workflowId });
    console.log(JSON.stringify({ root, offline: true, supabase: false, vercel: false, result }, null, 2));
    if (!result.ok) process.exitCode = 1;
    return;
  }

  const real = process.env.RIMVIO_LOCAL_REAL === "1" || args.includes("--real");
  const utterance =
    args.filter((arg) => arg !== "--real").join(" ").trim() ||
    process.env.RIMVIO_LOCAL_UTTERANCE?.trim() ||
    "반도체 섹터 브리프를 엑셀로 만들어줘";
  if (real) {
    process.env.RIMVIO_ALLOW_REAL_DESKTOP = "1";
    process.env.RIMVIO_ALLOW_REAL_FILES = "1";
    process.env.RIMVIO_ALLOW_REAL_INSTALL = "1";
  }
  const { runProductAgent } = await import("../lib/action-platform/agent");
  const {
    installCsvMergeXlsxHubPackage,
    installDesktopPaintDrawHubPackage,
    installFileWriteHubPackage,
    installSoftwareDiscoverInstallHubPackage,
  } = await import("../lib/action-platform/hub-packages");
  await installFileWriteHubPackage();
  await installDesktopPaintDrawHubPackage();
  await installCsvMergeXlsxHubPackage();
  await installSoftwareDiscoverInstallHubPackage();

  const run = await runProductAgent(utterance, {
    actorId: "local-bench",
    dryRun: !real,
    allowRealDesktop: real,
    allowRealFiles: real,
    allowRealInstall: real,
    confirmSoftwareInstall: real,
    environment: "local_first",
    includeLocalHub: true,
  });
  console.log(
    JSON.stringify(
      {
        root,
        offline: true,
        supabase: false,
        vercel: false,
        dryRun: !real,
        utterance,
        status: run.status,
        dataMode: run.dataMode,
        executionMode: run.executionMode,
        message: run.message,
        plan: run.plan,
        workflow: run.composition?.workflow ?? null,
        executions: run.executions.map((row) => ({
          actionId: row.actionId,
          status: row.status,
          verified: row.verified,
          dataMode: row.dataMode,
          failureReason: row.failureReason,
          dryRun: row.output?.dryRun ?? null,
          paintOpened: row.output?.paintOpened ?? null,
          uiInteracted: row.output?.uiInteracted ?? null,
          imagePath: typeof row.output?.imagePath === "string" ? row.output.imagePath : null,
        })),
      },
      null,
      2,
    ),
  );
  if (run.status !== "succeeded") process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
