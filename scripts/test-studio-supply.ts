import assert from "node:assert/strict";
import { classifyStudioSupply, validateStudioSupply, buildStudioSupply, studioSupplyPath, routeStudioWorkspace, linkStudioResult, applyStudioPageRoute, createStudioWorkspace } from "../lib/action-platform/studio-supply";

assert.equal(classifyStudioSupply("그림판에 로켓을 그려"), "action");
assert.equal(classifyStudioSupply("종가: 70000"), "data");
assert.equal(classifyStudioSupply("그림판은 연필로 선을 긋는 방법"), "knowledge");
assert.equal(classifyStudioSupply("검색 다음 검사"), "workflow");
assert.equal(classifyStudioSupply("빈 결과면 실패로 보는 검사"), "verification");

const data = buildStudioSupply("종가: 70000");
assert.equal(data.kind, "data");
if (data.kind === "data") {
  assert.equal(data.records[0]?.종가, 70000);
  assert.equal(data.schema.종가, "number");
  assert.equal(validateStudioSupply(data).length, 0);
  assert.ok(studioSupplyPath(data).startsWith("data/"));
}

const workflow = buildStudioSupply("검색 다음 검사");
assert.equal(workflow.kind, "workflow");
if (workflow.kind === "workflow") assert.equal(workflow.steps.length, 2);

const single = buildStudioSupply("검색만 해");
assert.equal(single.kind, "action");
assert.equal(studioSupplyPath(single), "action.json");

const sales = { id: "sales", title: "2026년 매출 분석", kind: "action" as const };
const market = { id: "market", title: "외식업 시장 조사" };
const forecast = { id: "forecast", title: "매출 예측" };

const stay = routeStudioWorkspace("이 파일에서 3월 데이터만 추출해 줘.", sales, [market, forecast]);
assert.equal(stay.decision, "stay");

const openedFact = routeStudioWorkspace("2026년 국내 외식업 시장 규모가 얼마야?", sales, [market]);
assert.equal(openedFact.decision, "open");
if (openedFact.decision === "open") assert.equal(openedFact.kind, "data");

const openedMethod = routeStudioWorkspace("매출을 예측하는 다른 방법도 만들어 줘.", sales, [forecast]);
assert.equal(openedMethod.decision, "open");
if (openedMethod.decision === "open") assert.equal(openedMethod.kind, "knowledge");

const proposed = routeStudioWorkspace("이 파일로 시장 규모도 볼 수 있어?", sales, [market]);
assert.equal(proposed.decision, "propose");

const linked = routeStudioWorkspace("이 방법을 매출 분석에 적용해 줘.", { id: "forecast", title: "매출 예측", kind: "knowledge" }, [{ id: "sales", title: "매출 분석" }]);
assert.equal(linked.decision, "link");
if (linked.decision === "link") {
  assert.equal(linked.fromId, "forecast");
  assert.equal(linked.toId, "sales");
  assert.equal(linkStudioResult(linked.fromId, linked.toId, "시장 성장률 4.2%").result, "시장 성장률 4.2%");
}

const salesPage = createStudioWorkspace("sales", "매출 분석", "action");
salesPage.conversation = ["3월 매출을 정리했다"];
const opened = applyStudioPageRoute([salesPage], "sales", "2026년 국내 외식업 시장 규모가 얼마야?", () => "market");
assert.equal(opened.pages.length, 2);
assert.equal(opened.activeId, "market");
assert.equal(opened.pages[0]?.id, "sales");
assert.equal(opened.receiveOn, "market");
assert.equal(opened.pages[1]?.kind, "data");

const proposedPages = applyStudioPageRoute([salesPage], "sales", "이 파일로 시장 규모도 볼 수 있어?", () => "extra");
assert.equal(proposedPages.pages.length, 1);
assert.equal(proposedPages.proposal?.kind, "data");
assert.equal(proposedPages.receiveOn, null);

const forecastPage = createStudioWorkspace("forecast", "매출 예측", "knowledge");
forecastPage.artifacts = ["시장 성장률 4.2%"];
const brought = applyStudioPageRoute([salesPage, forecastPage], "forecast", "이 방법을 매출 분석에 적용해 줘.", () => "unused");
assert.equal(brought.activeId, "sales");
assert.equal(brought.pages.length, 2);
assert.match(brought.pages.find((page) => page.id === "sales")?.conversation.at(-1) ?? "", /시장 성장률 4\.2%/);
assert.equal(brought.receiveOn, null);

console.log("studio supply ok");
