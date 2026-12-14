import assert from "node:assert/strict";
import { BUILTIN_ACTIONS } from "../lib/action-platform/builtins";
import { inferActionRole, preferredRolesForUtterance } from "../lib/action-platform/action-role";
import { discoverHubActions } from "../lib/action-platform/discovery";
import { validateActionManifest } from "../lib/action-platform/validate";

async function main(): Promise<void> {
  for (const action of BUILTIN_ACTIONS) {
    const result = validateActionManifest(action);
    assert.equal(result.ok, true, `${action.id}: ${result.ok ? "" : result.errors.join(",")}`);
    assert.ok(inferActionRole(action));
  }

  assert.equal(inferActionRole({ category: "system", intent: "system_shutdown", tags: ["shutdown"], role: "interact" }), "interact");
  assert.deepEqual(
    preferredRolesForUtterance("삼성전자 주가 분석해서 엑셀 보고서 만들어줘").sort(),
    ["compute", "create", "data_access"].sort(),
  );
  assert.deepEqual(preferredRolesForUtterance("오늘 일정만 정리해줘"), []);

  const hits = await discoverHubActions("판매처 가격 비교해서 엑셀로 만들어줘");
  assert.ok(hits.length > 0);
  assert.ok(hits.some((h) => h.reasons.some((r) => r.startsWith("role:"))));

  console.log("test-action-role: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
