import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BUILTIN_ACTIONS } from "../lib/action-platform/builtins";
import { runProductAgent } from "../lib/action-platform/agent";
import { composeActionPlan, schemasCompatible } from "../lib/action-platform/composer";
import { discoverHubActions, isShutdownUtterance, parseIntent } from "../lib/action-platform/discovery";
import {
  buildDiscoveryDocument,
  cosineSimilarity,
  DISCOVERY_EMBED_VERSION,
  embedBag,
} from "../lib/action-platform/discovery-embed";
import {
  artifactPath,
  authorizeAction,
  executeAction,
  readEvidence,
  readRuntimeDispatchCount,
  redactForEvidence,
  resetRuntimeDispatchCount,
} from "../lib/action-platform/runtime";
import {
  createMemoryActionRegistry,
  DB_ACTION_REGISTRY,
  fileActionRegistry,
  getExecutableAction,
  listActions,
  listExecutableActions,
  publishAction,
  setActionDeployment,
} from "../lib/action-platform/registry";
import {
  createAlphaVantageStockQuoteProvider,
  createMockStockQuoteProvider,
  parseCompanyNames,
} from "../lib/action-platform/providers/stock-quote";
import {
  resolveShutdownMode,
  runWindowsShutdown,
  WINDOWS_SHUTDOWN_FIXED,
} from "../lib/action-platform/windows-shutdown";
import { createProject, deleteProject, publishProject, runCodingAgent, writeProjectFile } from "../lib/action-platform/studio";
import {
  cancelTask,
  listEvents,
  listToolCatalog,
  loadTask,
  startCodingAgentTask,
} from "../lib/action-platform/coding-agent";
import { creatorContributions } from "../lib/action-platform/usage";
import { validateActionInput, validateActionManifest } from "../lib/action-platform/validate";
import { guidelineIssues } from "../lib/action-platform/guideline";

async function main(): Promise<void> {
const root = await mkdtemp(path.join(tmpdir(), "rimvio-action-platform-"));
process.env.ACTION_PLATFORM_ROOT = root;

try {
  const invalid = validateActionManifest({ name: "x" });
  assert.equal(invalid.ok, false);

  for (const action of BUILTIN_ACTIONS) {
    const parsed = validateActionManifest(action);
    assert.equal(parsed.ok, true, parsed.ok ? "" : parsed.errors.join(", "));
    assert.equal(guidelineIssues(action, action.id).length, 0);
  }

  const secret = structuredClone(BUILTIN_ACTIONS[0]!);
  secret.description = "sk_live_secret_value_should_fail";
  const secretParsed = validateActionManifest(secret);
  assert.equal(secretParsed.ok, false);

  const intent = parseIntent("삼성전자 최근 1년 주가를 분석하고 엑셀로 만들어줘");
  assert.ok(intent.tasks.length >= 2);
  assert.ok(intent.needs.includes("market_data") || intent.needs.includes("analysis"));

  // --- Discovery ---
  const researchHits = await discoverHubActions("이번 주 반도체 관련 주요 뉴스와 주가 흐름을 분석해서 Excel 보고서로 만들어줘.");
  assert.ok(researchHits[0]?.action.id === "research.sector-brief");

  // --- Composer score gate (unrelated commerce must not join research plan) ---
  const researchPlan = composeActionPlan(researchHits);
  assert.equal(researchPlan.nodes[0]?.actionId, "research.sector-brief");
  assert.ok(!researchPlan.nodes.some((node) => node.actionId === "commerce.price-compare"));
  assert.ok(researchPlan.notes.some((note) => /Hub Registry Manifest|Studio/.test(note)));

  const priceHits = await discoverHubActions("무선이어폰 가격을 판매처별로 비교하고 최저가를 엑셀로 만들어줘.");
  assert.equal(priceHits[0]?.action.id, "commerce.price-compare");
  assert.ok(priceHits[0]?.reasons.some((reason) => reason.startsWith("tag:") || reason.startsWith("capability:")));
  assert.ok(typeof priceHits[0]?.embeddingSimilarity === "number");
  const pricePlan = composeActionPlan(priceHits);
  assert.ok(!pricePlan.nodes.some((node) => node.actionId === "research.sector-brief"));

  // --- Schema matching ---
  const research = BUILTIN_ACTIONS.find((action) => action.id === "research.sector-brief")!;
  const priceAction = BUILTIN_ACTIONS.find((action) => action.id === "commerce.price-compare")!;
  const match = schemasCompatible(research, priceAction);
  assert.equal(typeof match.ok, "boolean");
  const inputOk = validateActionInput(priceAction, { query: "이어폰" });
  assert.equal(inputOk.ok, true);
  const inputBad = validateActionInput(priceAction, { query: 12 as unknown as string });
  assert.equal(inputBad.ok, false);

  // --- Discovery tags + local bag-hash embedding ---
  assert.equal(DISCOVERY_EMBED_VERSION, "baghash_v1");
  const embA = embedBag("가격 비교 판매처 최저가");
  const embB = embedBag("commerce price shopping compare");
  assert.equal(embA.length, 64);
  assert.ok(cosineSimilarity(embA, embA) > 0.99);
  assert.ok(cosineSimilarity(embA, embB) < cosineSimilarity(embA, embA));
  const priceDoc = buildDiscoveryDocument({
    id: priceAction.id,
    version: priceAction.version,
    name: priceAction.name,
    intent: priceAction.intent,
    description: priceAction.description,
    category: priceAction.category,
    tags: priceAction.tags,
    effects: priceAction.effects,
    preconditions: priceAction.preconditions,
    synonyms: priceAction.metadata.discoverySynonyms,
  });
  assert.ok(priceDoc.tags.includes("price"));
  assert.ok(priceDoc.vector.length === 64);
  assert.ok(BUILTIN_ACTIONS.every((action) => action.tags.length > 0));

  // --- system.shutdown Hub MVP ---
  const shutdownAction = BUILTIN_ACTIONS.find((action) => action.id === "system.shutdown");
  assert.ok(shutdownAction);
  assert.equal(isShutdownUtterance("컴퓨터 꺼."), true);
  assert.equal(isShutdownUtterance("PC 종료해."), true);
  assert.equal(isShutdownUtterance("컴퓨터 전원을 종료해줘."), true);
  assert.equal(isShutdownUtterance("시스템 종료해."), true);
  assert.equal(isShutdownUtterance("무선이어폰 가격 비교"), false);
  const shutdownIntent = parseIntent("컴퓨터 꺼.");
  assert.ok(shutdownIntent.needs.includes("system_shutdown") || shutdownIntent.needs.includes("shutdown"));
  for (const phrase of ["컴퓨터 꺼.", "PC 종료해.", "컴퓨터 전원을 종료해줘.", "시스템 종료해."]) {
    const hits = await discoverHubActions(phrase);
    assert.equal(hits[0]?.action.id, "system.shutdown", phrase);
    const plan = composeActionPlan(hits);
    assert.equal(plan.nodes.length, 1);
    assert.equal(plan.nodes[0]?.actionId, "system.shutdown");
  }
  const noShutdownInPrice = await discoverHubActions("무선이어폰 가격을 판매처별로 비교하고 최저가를 엑셀로 만들어줘.");
  assert.ok(!noShutdownInPrice.some((hit) => hit.action.id === "system.shutdown"));
  assert.equal(authorizeAction(shutdownAction!, {}).ok, false);
  assert.equal(authorizeAction(shutdownAction!, { approvedDestructive: true }).ok, true);
  const shutdownSchema = validateActionInput(shutdownAction!, { confirmation: true });
  assert.equal(shutdownSchema.ok, true);
  assert.equal(resolveShutdownMode({}), "dry_run");
  assert.equal(resolveShutdownMode({ allowRealShutdown: true, dryRun: false }), "dry_run"); // env gate off
  const dry = await runWindowsShutdown("dry_run");
  assert.equal(dry.accepted, true);
  assert.equal(dry.status, "dry_run");
  assert.equal(dry.machinePoweredOff, false);
  assert.equal(dry.command, WINDOWS_SHUTDOWN_FIXED.label);
  const blockedShutdown = await executeAction(shutdownAction!, { confirmation: true }, { recordUsage: false });
  assert.equal(blockedShutdown.outcome, "failed");
  assert.ok(blockedShutdown.checks.some((check) => check.rule === "permission"));
  const noConfirm = await executeAction(
    shutdownAction!,
    { confirmation: false },
    { approvedDestructive: true, recordUsage: false },
  );
  assert.equal(noConfirm.outcome, "failed");
  assert.ok(noConfirm.failureReason);
  const shutdownRun = await executeAction(
    shutdownAction!,
    { confirmation: true },
    { approvedDestructive: true, dryRun: true, recordUsage: false },
  );
  assert.equal(shutdownRun.verified, true);
  assert.equal(shutdownRun.outcome, "succeeded");
  assert.equal(shutdownRun.runtimeAdapter, "windows-local");
  assert.equal(shutdownRun.output.status, "dry_run");
  assert.equal(shutdownRun.output.machinePoweredOff, false);
  assert.ok(shutdownRun.evidenceId);
  const shutdownEvidence = await readEvidence(shutdownRun.evidenceId!);
  assert.equal(shutdownEvidence?.actionId, "system.shutdown");
  assert.equal(shutdownEvidence?.actionVersion, "1.0.0");
  assert.equal(shutdownEvidence?.runtime.adapter, "windows-local");
  assert.equal(shutdownEvidence?.verified, true);
  const agentNeedsConfirm = await runProductAgent("컴퓨터 꺼.");
  assert.equal(agentNeedsConfirm.status, "failed");
  assert.ok(agentNeedsConfirm.message.includes("확인"));
  const agentDry = await runProductAgent("컴퓨터 꺼.", { confirmDestructive: true, dryRun: true });
  assert.equal(agentDry.status, "succeeded");
  assert.equal(agentDry.plan[0]?.actionId, "system.shutdown");
  assert.equal(agentDry.executions[0]?.output.status, "dry_run");
  assert.ok(agentDry.evidenceIds.length >= 1);
  assert.ok(agentDry.message.includes("종료되지 않았습니다") || agentDry.message.includes("Dry Run"));

  // Hub-driven capability: publish → unpublish (0 dispatches) → republish → delete
  try {
    await setActionDeployment("system.shutdown", "published");
    resetRuntimeDispatchCount();
    const publishedRun = await runProductAgent("컴퓨터 꺼.", { confirmDestructive: true, dryRun: true });
    assert.equal(publishedRun.status, "succeeded");
    assert.equal(publishedRun.plan[0]?.actionId, "system.shutdown");
    assert.equal(readRuntimeDispatchCount(), 1);
    assert.ok(await getExecutableAction("system.shutdown"));

    resetRuntimeDispatchCount();
    await setActionDeployment("system.shutdown", "disabled");
    assert.equal(await getExecutableAction("system.shutdown"), null);
    assert.ok(!(await listExecutableActions()).some((action) => action.id === "system.shutdown"));
    const disabledRun = await runProductAgent("컴퓨터 꺼.", { confirmDestructive: true, dryRun: true });
    assert.equal(disabledRun.status, "failed");
    assert.equal(disabledRun.executions.length, 0);
    assert.equal(readRuntimeDispatchCount(), 0);
    assert.match(disabledRun.message, /비활성화/);
    assert.ok(disabledRun.evidenceIds[0]);
    const disabledEvidence = await readEvidence(disabledRun.evidenceIds[0]!);
    assert.equal(disabledEvidence?.outcome, "failed");
    assert.equal(disabledEvidence?.output.status, "not_dispatched");
    assert.match(String(disabledEvidence?.failureReason), /비활성화/);

    resetRuntimeDispatchCount();
    await setActionDeployment("system.shutdown", "published");
    const republished = await runProductAgent("컴퓨터 꺼.", { confirmDestructive: true, dryRun: true });
    assert.equal(republished.status, "succeeded");
    assert.equal(readRuntimeDispatchCount(), 1);

    resetRuntimeDispatchCount();
    await setActionDeployment("system.shutdown", "deleted");
    assert.equal(await getExecutableAction("system.shutdown"), null);
    const deletedRun = await runProductAgent("PC 종료해.", { confirmDestructive: true, dryRun: true });
    assert.equal(deletedRun.status, "failed");
    assert.equal(deletedRun.executions.length, 0);
    assert.equal(readRuntimeDispatchCount(), 0);
    assert.match(deletedRun.message, /삭제/);
    const deletedEvidence = await readEvidence(deletedRun.evidenceIds[0]!);
    assert.equal(deletedEvidence?.verified, false);
    assert.match(String(deletedEvidence?.failureReason), /삭제/);
    assert.equal(deletedEvidence?.output.status, "not_dispatched");
  } finally {
    await setActionDeployment("system.shutdown", "published");
  }
  const agentSource = await readFile(path.join(process.cwd(), "lib/action-platform/agent.ts"), "utf8");
  assert.ok(!agentSource.includes("shutdown.exe"));
  assert.ok(!agentSource.includes("spawn("));
  assert.ok(!agentSource.includes("child_process"));
  assert.ok(!agentSource.includes("system.shutdown"));
  assert.ok(!agentSource.includes("listProjectFiles"));
  assert.ok(!agentSource.includes("src/actions"));
  assert.ok(agentSource.includes("discoverHubActions"));
  assert.ok(agentSource.includes("searchHubResources"));
  assert.ok(agentSource.includes("composeFromDiscovery"));
  assert.ok(agentSource.includes("executeCompositionPlan"));
  assert.ok(!agentSource.includes("executeAction("));
  // New Hub Action discoverable without Agent hardcoding that id in discovery boosts
  const custom = structuredClone(shutdownAction!);
  custom.id = "system.demo-ping";
  custom.name = "데모 핑";
  custom.intent = "system_demo_ping";
  custom.description = "Hub 등록만으로 Agent가 발견할 수 있는지 증명하는 데모 Action입니다.";
  custom.steps = [{ id: "shutdown", type: "windows_shutdown", delaySeconds: 60 }];
  custom.permissions = [
    {
      id: "os-shutdown",
      label: "demo",
      scope: "os.power",
      risk: "critical",
      destructive: true,
      requiresConfirmation: true,
    },
  ];
  custom.metadata = { ...custom.metadata, testInput: { confirmation: true } };
  await publishAction(custom);
  const customHits = await discoverHubActions("시스템 종료해.");
  assert.equal(customHits[0]?.action.id, "system.shutdown");
  assert.ok((await listActions()).some((action) => action.id === "system.demo-ping"));

  // --- Registry ports ---
  assert.equal(DB_ACTION_REGISTRY.implemented, false);
  const listed = await fileActionRegistry.listActions();
  assert.ok(listed.some((action) => action.id === "commerce.price-compare"));
  assert.ok(listed.some((action) => action.id === "system.shutdown"));
  const memory = createMemoryActionRegistry();
  assert.equal((await memory.getAction("commerce.price-compare"))?.metadata.dataMode, "fixture");

  // --- Permission ---
  assert.equal(authorizeAction(priceAction, {}).ok, true);
  const networkedAuth = authorizeAction(
    { ...priceAction, runtimeRequirements: { adapter: "api", network: true } },
    {},
  );
  assert.equal(networkedAuth.ok, false);

  // --- Runtime dispatch + Verification + Evidence (MVP Action) ---
  const dispatched = await executeAction(
    priceAction,
    { query: "이어폰", apiKey: "sk_live_should_redact" },
    { recordUsage: false, idempotencyKey: "e2e-price-1" },
  );
  assert.equal(dispatched.outcome, "succeeded");
  assert.equal(dispatched.verified, true);
  assert.equal(dispatched.dataMode, "fixture");
  assert.equal(dispatched.runtimeAdapter, "fixture");
  assert.equal(dispatched.output.lowestPrice, 76000);
  assert.ok(dispatched.evidenceId);
  const evidence = await readEvidence(dispatched.evidenceId!);
  assert.ok(evidence);
  assert.equal(evidence!.actionId, "commerce.price-compare");
  assert.equal(evidence!.actionVersion, priceAction.version);
  assert.equal(evidence!.verified, true);
  assert.equal(evidence!.runtime.adapter, "fixture");
  assert.equal(evidence!.input.apiKey, "[redacted]");
  assert.ok(evidence!.artifactSha256);

  const duplicate = await executeAction(priceAction, { query: "이어폰" }, {
    recordUsage: false,
    idempotencyKey: "e2e-price-1",
  });
  assert.equal(duplicate.id, dispatched.id);

  const schemaBlocked = await executeAction(priceAction, {}, { recordUsage: false });
  assert.equal(schemaBlocked.outcome, "failed");
  assert.ok(schemaBlocked.checks.some((check) => check.rule === "input_schema" && !check.passed));
  assert.ok(schemaBlocked.failureReason);

  const redacted = redactForEvidence({ password: "x", ok: 1 });
  assert.equal(redacted.password, "[redacted]");
  assert.equal(redacted.ok, 1);

  // --- Hub-only Agent E2E ---
  const brief = await runProductAgent("이번 주 반도체 관련 주요 뉴스와 주가 흐름을 분석해서 Excel 보고서로 만들어줘.");
  assert.equal(brief.status, "succeeded");
  assert.equal(brief.dataMode, "fixture");
  assert.equal(brief.plan[0]?.actionId, "research.sector-brief");
  assert.ok(brief.phases.some((phase) => phase.id === "discover" && phase.status === "done"));
  assert.ok(brief.phases.some((phase) => phase.id === "compose" && phase.status === "done"));
  assert.ok(brief.phases.some((phase) => phase.id === "schema" && phase.status === "done"));
  assert.equal(brief.executions[0]?.verified, true);
  assert.ok(brief.evidenceIds.length >= 1);
  assert.ok(brief.artifacts[0]);
  const briefBytes = await readFile(artifactPath(brief.executions[0]!.id));
  assert.equal(briefBytes.readUInt32LE(0), 0x04034b50);
  assert.ok(briefBytes.includes(Buffer.from("삼성전자")));
  assert.ok(briefBytes.includes(Buffer.from("fixture:semiconductor-week")));

  const prices = await runProductAgent("무선이어폰 가격을 판매처별로 비교하고 최저가를 엑셀로 만들어줘.");
  assert.equal(prices.status, "succeeded");
  assert.equal(prices.plan[0]?.actionId, "commerce.price-compare");
  assert.equal(prices.plan.some((node) => node.actionId === "research.sector-brief"), false);
  assert.equal(prices.executions[0]?.output.lowestPrice, 76000);
  assert.equal(prices.executions[0]?.output.lowestSeller, "샘플샵");
  assert.equal(prices.dataMode, "fixture");
  assert.ok(prices.evidenceIds[0]);
  const priceEvidence = await readEvidence(prices.evidenceIds[0]!);
  assert.equal(priceEvidence?.outcome, "succeeded");

  const missing = await runProductAgent("오늘 일정만 정리해줘");
  assert.equal(missing.status, "failed");
  assert.equal(missing.artifacts.length, 0);
  assert.ok(missing.phases.some((phase) => phase.id === "discover" && phase.status === "failed"));

  const once = structuredClone(research);
  once.recovery.maxAttempts = 1;
  const failed = await executeAction(once, { sector: "반도체" }, { injectFailureOnce: true, recordUsage: false });
  // Runtime finished checks, but injected failure → business partial (not verified success)
  assert.equal(failed.outcome, "partial");
  assert.equal(failed.status, "partial");
  assert.equal(failed.verified, false);
  assert.ok(failed.evidenceId);
  const failedEvidence = await readEvidence(failed.evidenceId!);
  assert.equal(failedEvidence?.retried, false);
  assert.ok(failedEvidence?.failureReason);

  const retried = await executeAction(research, { sector: "반도체" }, { injectFailureOnce: true, recordUsage: false });
  assert.equal(retried.status, "succeeded");
  assert.equal(retried.recoveryAttempts.length, 1);
  assert.equal(retried.outcome, "succeeded");

  const networked = structuredClone(priceAction);
  networked.runtimeRequirements = { adapter: "api", network: true };
  const denied = await executeAction(networked, { query: "이어폰" }, { recordUsage: false });
  assert.equal(denied.status, "failed");
  assert.equal(denied.verified, false);

  // --- research.stock-brief (mock vs live separated) ---
  const stockBrief = BUILTIN_ACTIONS.find((action) => action.id === "research.stock-brief")!;
  assert.equal(parseCompanyNames("삼성전자와 SK하이닉스의 최신 주가").join(","), "삼성전자,SK하이닉스");
  const stockUtterance = "삼성전자와 SK하이닉스의 최신 주가 및 주요 정보를 조사해서 Excel로 정리해줘.";
  const stockHits = await discoverHubActions(stockUtterance);
  assert.equal(stockHits[0]?.action.id, "research.stock-brief");
  const stockPlan = composeActionPlan(stockHits);
  assert.equal(stockPlan.nodes[0]?.actionId, "research.stock-brief");
  assert.ok(!stockPlan.nodes.some((node) => node.actionId === "research.sector-brief"));
  assert.equal(authorizeAction(stockBrief, {}).ok, false);
  assert.equal(authorizeAction(stockBrief, { approvedNetwork: true }).ok, true);
  const stockSchemaBad = await executeAction(stockBrief, { companies: "삼성전자" }, { approvedNetwork: true, recordUsage: false });
  assert.equal(stockSchemaBad.outcome, "failed");
  assert.ok(stockSchemaBad.checks.some((check) => check.rule === "input_schema"));

  const missingKey = createAlphaVantageStockQuoteProvider(undefined);
  const keyFail = await executeAction(
    stockBrief,
    { companies: ["삼성전자"], market: "KRX" },
    { approvedNetwork: true, recordUsage: false, stockProvider: missingKey },
  );
  assert.equal(keyFail.verified, false);
  assert.equal(keyFail.dataMode, "fixture");
  assert.ok(keyFail.failureReason);

  const providerErr = createMockStockQuoteProvider([]);
  const errRun = await executeAction(
    stockBrief,
    { companies: ["삼성전자"], market: "KRX" },
    { approvedNetwork: true, recordUsage: false, stockProvider: providerErr },
  );
  assert.equal(errRun.verified, false);
  assert.notEqual(errRun.dataMode, "live");

  const mockOk = createMockStockQuoteProvider([
    {
      query: "삼성전자",
      companyName: "삼성전자",
      symbol: "005930.KS",
      market: "KRX",
      price: 1,
      currency: "KRW",
      asOf: "2020-01-01T00:00:00.000Z",
      sourceUrl: "https://example.test/mock",
      status: "ok",
      timeliness: "delayed",
      error: null,
    },
    {
      query: "없는기업",
      companyName: "없는기업",
      symbol: "",
      market: "",
      price: null,
      currency: null,
      asOf: null,
      sourceUrl: null,
      status: "unresolved",
      timeliness: null,
      error: "unresolved",
    },
  ]);
  const partialMock = await executeAction(
    stockBrief,
    { companies: ["삼성전자", "없는기업"], market: "KRX" },
    { approvedNetwork: true, recordUsage: false, stockProvider: mockOk },
  );
  assert.equal(partialMock.outcome, "partial");
  assert.equal(partialMock.verified, false);
  assert.equal(partialMock.dataMode, "fixture");
  assert.ok(partialMock.artifactFileName);
  assert.ok(partialMock.checks.some((check) => check.rule === "live_quotes" && !check.passed));
  const mockEvidence = await readEvidence(partialMock.evidenceId!);
  assert.equal(mockEvidence?.dataMode, "fixture");
  assert.equal(mockEvidence?.output.providerKind, "mock");

  const stockAgent = await runProductAgent(stockUtterance);
  assert.equal(stockAgent.plan[0]?.actionId, "research.stock-brief");
  if (stockAgent.status === "succeeded") {
    assert.equal(stockAgent.dataMode, "live");
    assert.ok(stockAgent.artifacts[0]);
    assert.ok(stockAgent.evidenceIds[0]);
    const liveEv = await readEvidence(stockAgent.evidenceIds[0]!);
    assert.equal(liveEv?.dataMode, "live");
    assert.notEqual(liveEv?.output.providerKind, "mock");
    const xlsx = await readFile(artifactPath(stockAgent.executions[0]!.id));
    assert.equal(xlsx.readUInt32LE(0), 0x04034b50);
  } else {
    assert.notEqual(stockAgent.dataMode, "live");
    assert.ok(stockAgent.executions[0]?.failureReason);
  }

  try {
    await setActionDeployment("research.stock-brief", "disabled");
    resetRuntimeDispatchCount();
    const unpublished = await runProductAgent(stockUtterance);
    assert.equal(unpublished.status, "failed");
    assert.equal(unpublished.executions.length, 0);
    assert.equal(readRuntimeDispatchCount(), 0);
  } finally {
    await setActionDeployment("research.stock-brief", "published");
  }
  assert.ok(denied.checks.some((check) => check.rule === "permission" && !check.passed));

  const catalog = listToolCatalog();
  assert.ok(catalog.some((tool) => tool.name === "file.create" && tool.shipped));
  assert.ok(catalog.some((tool) => tool.name === "browser.launch" && tool.shipped));
  assert.ok(catalog.some((tool) => tool.name === "browser.open" && tool.shipped));

  const project = await createProject("가격 비교");
  const coded = await runCodingAgent(
    project.id,
    "쿠팡에서 특정 상품의 가격을 검색하고, 여러 판매처 가격을 비교하고, 최저가를 분석해서 Excel 보고서로 만들어주는 Action을 개발해줘.",
  );
  assert.equal(coded.status, "ready");
  assert.ok(coded.changes.some((change) => change.path === "action.json"));
  assert.ok(coded.changes.some((change) => change.path === "handler.ts"));
  assert.ok(coded.changes.some((change) => change.path.includes("src/actions/") && change.path.endsWith("index.ts")));
  assert.ok(coded.releaseId);
  assert.equal(coded.execution?.verified, true);
  await assert.rejects(() => publishProject(project.id, false));
  const published = await publishProject(project.id, true);
  assert.equal(published.publishedActionId, `studio.${project.id}`);
  const actions = await listActions();
  assert.ok(actions.some((action) => action.id === `studio.${project.id}`));

  const guided = await startCodingAgentTask({
    projectId: project.id,
    userRequest: "쿠팡에서 갤럭시 S26 가격을 검색하고 최저가를 분석하는 Action을 만들어줘.",
    mode: "rimvio_guide",
    forceDeterministic: true,
  });
  assert.equal(guided.status, "completed");
  assert.equal(guided.guideline?.passed, true);
  assert.equal(guided.verificationResults?.verified, true);
  assert.ok(guided.releaseId);
  assert.ok(guided.toolCalls.length >= 5);
  assert.ok(guided.executionPlan.some((step) => step.id === "verify" && step.status === "done"));
  const events = await listEvents(guided.id);
  assert.ok(events.some((event) => event.type === "task_started"));
  assert.ok(events.some((event) => event.type === "task_completed"));
  const reloaded = await loadTask(guided.id);
  assert.equal(reloaded?.status, "completed");

  const normalProject = await createProject("일반 모드");
  const normal = await startCodingAgentTask({
    projectId: normalProject.id,
    userRequest: "가격 검색 UI 메모만 남겨줘",
    mode: "normal",
    forceDeterministic: true,
  });
  assert.equal(normal.status, "completed");
  assert.equal(normal.releaseId, null);
  assert.ok(normal.createdFiles.includes("NOTES.md"));

  const cancelProject = await createProject("취소");
  const cancellable = await startCodingAgentTask({
    projectId: cancelProject.id,
    userRequest: "섹터 브리프 Action",
    mode: "rimvio_guide",
    forceDeterministic: true,
  });
  const cancelled = await cancelTask(cancellable.id);
  assert.equal(cancelled?.status, "cancelled");

  const { resolveTaskModelSelection, listRegistryModels } = await import("../lib/action-platform/llm");
  assert.ok(listRegistryModels("openai").length > 0);
  const autoNoKeys = await resolveTaskModelSelection({
    mode: "auto",
    utterance: "복잡한 Action 다중 파일 개발",
    agentMode: "rimvio_guide",
    requiresToolCalling: true,
  });
  assert.equal(autoNoKeys.mode, "auto");
  // Without keys in temp env, selection may be empty — must not invent success.
  if (!process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY && !process.env.GEMINI_API_KEY && !process.env.XAI_API_KEY) {
    assert.equal(autoNoKeys.model, null);
  }

  const { browserLaunch, browserOpen, browserInspect, browserClose, browserGetDom } = await import(
    "../lib/action-platform/browser/runtime"
  );
  const session = await browserLaunch(project.id, { headless: true });
  const opened = await browserOpen(session.id, "about:blank");
  assert.ok(opened.url.includes("blank") || opened.url === "about:blank");
  const inspected = await browserInspect(session.id);
  assert.equal(typeof inspected.title, "string");
  const dom = await browserGetDom(session.id);
  assert.ok(dom.html.length > 0);
  await browserClose(session.id);

  await assert.rejects(() => writeProjectFile(project.id, ".env", "SECRET=1"));
  await assert.rejects(() => deleteProject(project.id, "nope"));

  const contributions = await creatorContributions();
  assert.ok(contributions.some((row) => row.creatorId === "rimvio" && row.verifiedCalls >= 2));

  console.log("test-action-platform: ok");
} finally {
  await rm(root, { recursive: true, force: true });
}
}

void main();
