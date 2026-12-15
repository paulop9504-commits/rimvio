const form = document.getElementById("bench-form");
const input = document.getElementById("utterance");
const button = document.getElementById("run");
const realBox = document.getElementById("real");
const out = document.getElementById("out");

function show(value) {
  out.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

function acquisitionLine(body) {
  const row = body && body.trustedAcquisition;
  if (!row || typeof row.message !== "string") return "";
  return row.message;
}

function pointerVerdict(body) {
  const execs = body && Array.isArray(body.executions) ? body.executions : [];
  const paint = execs.find((item) => item && item.actionId === "desktop.paint-draw");
  if (!paint) return "";
  if (paint.dryRun === true || body.dryRun === true) return "Dry-run. 마우스는 움직이지 않았습니다.";
  if (paint.uiInteracted === true) return "마우스가 그림판 도화지 위에서 직접 칠했습니다.";
  if (paint.paintOpened === true) return "포인터 입력이 없습니다. 그림 파일만 열린 상태입니다.";
  return "";
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const utterance = input.value.trim();
  if (!utterance || !window.rimvioDesktop?.localBenchRun) {
    show("요청이 없거나 이 창이 로컬 실험 앱이 아닙니다.");
    return;
  }
  const real = realBox.checked === true;
  button.disabled = true;
  show(real ? "실행 중. 이 PC에서 실제로 진행합니다." : "실행 중. Dry-run이며 클라우드에 연결하지 않습니다.");
  void window.rimvioDesktop.localBenchRun(utterance, real).then((result) => {
    button.disabled = false;
    if (!result || result.ok === false) {
      show(result || { ok: false, reason: "no_result" });
      return;
    }
    const body = result.result || result;
    const message = body && typeof body.message === "string" ? body.message : "";
    const verdict = pointerVerdict(body);
    const head = [acquisitionLine(body), verdict, message].filter(Boolean).join("\n");
    show(head ? `${head}\n\n${JSON.stringify(body, null, 2)}` : body);
    const workflowId = body?.workflow?.workflowId || body?.result?.workflowId;
    if (workflowId && window.rimvioDesktop.localBenchStatus) {
      void window.rimvioDesktop.localBenchStatus(workflowId).then((status) => {
        const packed = { run: body, checkpoint: status?.result || status };
        show(head ? `${head}\n\n${JSON.stringify(packed, null, 2)}` : packed);
      });
    }
  });
});
