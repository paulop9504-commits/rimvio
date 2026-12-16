/**
 * Multi-file development for the Studio coding agent.
 * Plans and checks a change across the project the agent already has.
 * Writes still go through the existing file tools. This is not a second runtime.
 */
import ts from "typescript";

export const MULTI_FILE_CYCLE = [
  { id: "requirements", title: "요구사항 분석" },
  { id: "context", title: "프로젝트 Context 검색" },
  { id: "targets", title: "변경 대상 파일 식별" },
  { id: "plan", title: "개발 계획 수립" },
  { id: "analyze", title: "기존 코드 분석" },
  { id: "implement", title: "파일별 구현" },
  { id: "links", title: "파일 간 연결 확인" },
  { id: "types", title: "타입 및 문법 검사" },
  { id: "test", title: "테스트 실행" },
  { id: "repair", title: "오류 수정" },
  { id: "diff", title: "Diff 검토" },
  { id: "report", title: "결과 보고" },
] as const;

export type ProjectSource = { path: string; contents: string };

export type MultiFileGroup = {
  path: string;
  reason: string;
  created: boolean;
  base: string;
  next: string;
  hunk: { find: string; replace: string } | null;
};

export type DependencyReview = {
  newPackages: string[];
  lockfileChanged: boolean;
  approvalRequired: boolean;
  message: string;
};

export type MultiFilePlan = {
  summary: string;
  requirements: string[];
  analysis: string[];
  related: string[];
  targets: string[];
  groups: MultiFileGroup[];
  command: string;
  helper: string;
  field: string;
  source: string;
  typePath: string;
  testPath: string | null;
  wires: Array<{ name: string; path: string }>;
  preserve: string | null;
  dependency: DependencyReview;
};

export type MultiFileEvidence = {
  stages: Array<{ id: string; status: string; detail: string }>;
  related: string[];
  created: string[];
  modified: string[];
  attemptedDiffs: Array<{ path: string; added: number; removed: number }>;
  diskDiffs: Array<{ path: string; added: number; removed: number }>;
  dependency: DependencyReview;
  links: string[];
  syntax: string[];
  command: string | null;
  testPassed: boolean;
  partial: { path: string; applied: string[]; restored: boolean; message: string } | null;
};

/** Test seam. A user edit can land between two files of one plan. */
export const multiFileApplyHooks: {
  beforePath?: (filePath: string) => Promise<void> | void;
} = {};

const BUILTINS = new Set([
  "assert",
  "buffer",
  "child_process",
  "crypto",
  "events",
  "fs",
  "http",
  "https",
  "module",
  "os",
  "path",
  "stream",
  "url",
  "util",
  "zlib",
]);

const LOCKFILES = ["package-lock.json", "pnpm-lock.yaml", "yarn.lock"];

type Style = { semi: boolean; quote: '"' | "'"; indent: string; moduleKind: "cjs" | "esm" };
type Fn = { name: string; params: string[]; bodyStart: number; bodyEnd: number; body: string };

export function planMultiFileDevelopment(
  request: string,
  files: ProjectSource[],
): { ok: true; plan: MultiFilePlan } | { ok: false; message: string } | null {
  const typeMatch = request.match(/([A-Za-z_][\w]*)\s*타입에\s*선택\s*필드\s*([A-Za-z_][\w]*)/);
  const moduleMatch = request.match(/새\s*모듈\s+([A-Za-z0-9_./-]+\.(?:ts|tsx|js|mjs|cjs))/);
  const helperMatch = request.match(/함수\s+([A-Za-z_][\w]*)\s*로/);
  const sourceMatch = request.match(/([A-Za-z_][\w]*)에\s*세율을\s*곱/);
  const wireMatch = request.match(/연결\s*[:：]\s*([A-Za-z_][\w]*(?:\s*,\s*[A-Za-z_][\w]*)*)/);
  const expectMatch = request.match(/([A-Za-z_][\w]*)(?:가|이)\s*([0-9]+(?:\.[0-9]+)?)\s*이면\s*([0-9]+(?:\.[0-9]+)?)/);
  if (!typeMatch || !moduleMatch || !helperMatch || !sourceMatch || !wireMatch || !expectMatch) return null;

  const typeName = typeMatch[1] ?? "";
  const field = typeMatch[2] ?? "";
  const helper = helperMatch[1] ?? "";
  const source = sourceMatch[1] ?? "";
  const rate = Number(expectMatch[2]);
  const expected = Number(expectMatch[3]);
  if (expectMatch[1] !== field) return { ok: false, message: "기대값에 적은 필드와 추가할 필드가 다릅니다." };
  if (!Number.isFinite(rate) || !Number.isFinite(expected) || rate < 0) {
    return { ok: false, message: "세율과 기대값이 숫자가 아닙니다." };
  }
  const base = expected / (1 + rate);
  if (!Number.isFinite(base) || Math.abs(base * (1 + rate) - expected) > 1e-9) {
    return { ok: false, message: "기대값이 금액과 세율로 맞지 않습니다." };
  }

  let modulePath = safePath(moduleMatch[1] ?? "");
  if (!modulePath) return { ok: false, message: "모듈 경로가 작업 공간 밖입니다." };

  const locatedType = findType(files, typeName);
  if (!locatedType) return { ok: false, message: `${typeName} 타입을 프로젝트에서 찾지 못했습니다.` };
  const typeExt = locatedType.path.match(/\.(tsx|ts|mjs|cjs|js)$/)?.[0] ?? ".js";
  if (!files.some((file) => file.path === modulePath) && !modulePath.endsWith(typeExt)) {
    modulePath = safePath(modulePath.replace(/\.(tsx|ts|mjs|cjs|js)$/, typeExt));
    if (!modulePath) return { ok: false, message: "모듈 경로가 작업 공간 밖입니다." };
  }

  const wireNames = (wireMatch[1] ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (!wireNames.length || wireNames.some((name) => !isIdent(name))) {
    return { ok: false, message: "연결할 함수 이름이 없습니다." };
  }
  const wires: Array<{ name: string; path: string; fn: Fn }> = [];
  for (const name of wireNames) {
    const located = locateFunction(files, name);
    if (!located) return { ok: false, message: `${name} 함수를 프로젝트에서 찾지 못했습니다.` };
    if ("error" in located) return { ok: false, message: located.error };
    wires.push({ name, path: located.path, fn: located.fn });
  }

  const packageRequest = request.match(/패키지\s+([A-Za-z0-9@/_.-]+)/);
  if (packageRequest) {
    const name = packageName(packageRequest[1] ?? "");
    const declared = declaredPackages(files);
    if (name && !declared.has(name)) {
      return {
        ok: false,
        message: `새 패키지 ${name}는 승인이 필요합니다. package.json과 lockfile은 바꾸지 않았습니다.`,
      };
    }
  }

  const helpers = locateHelpers(files, helper);
  if (helpers.length > 1) return { ok: false, message: `${helper} 함수가 여러 파일에 있습니다.` };
  const helperPath = helpers[0] ?? modulePath;
  const styleSource = files.find((file) => file.path === wires[0]?.path) ?? files.find((file) => file.path === locatedType.path);
  const style = detectStyle(styleSource?.contents ?? "", styleSource?.path ?? helperPath);
  const analysis = [
    ...wires.map((wire) => `${wire.name}은 ${wire.path}에 있습니다.`),
    helpers.length ? `이미 있는 ${helper}를 재사용합니다.` : `${helperPath} 모듈을 새로 만듭니다.`,
    packageRequest ? "요청한 패키지는 이미 있어 다시 설치하지 않습니다." : "새 패키지를 설치하지 않습니다.",
  ];

  const groups: MultiFileGroup[] = [];
  if (!helpers.length) {
    if (files.some((file) => file.path === helperPath)) {
      return { ok: false, message: `${helperPath}가 이미 있어 덮어쓰지 않습니다.` };
    }
    const param = wires[0]?.fn.params[0] ?? "value";
    if (!isIdent(param)) return { ok: false, message: "함수 인자 이름을 확인하지 못했습니다." };
    const typeSpec = relativeSpec(helperPath, locatedType.path, projectKeepsExtensions(files));
    const rendered = renderModule({
      path: helperPath,
      style,
      helper,
      param,
      typeName,
      typeSpec,
      field,
      source,
      typescript: /\.tsx?$/.test(helperPath),
    });
    groups.push({
      path: helperPath,
      reason: "새 모듈을 추가합니다.",
      created: true,
      base: "",
      next: rendered,
      hunk: null,
    });
  }

  const typeFile = files.find((file) => file.path === locatedType.path);
  if (!typeFile) return { ok: false, message: `${locatedType.path} 파일을 읽지 못했습니다.` };
  const typed =
    locatedType.kind === "jsdoc"
      ? insertJsDocField(typeFile.contents, typeName, field)
      : insertTsField(typeFile.contents, typeName, field);
  if (typed === null) return { ok: false, message: `${typeName} 타입에 필드를 넣지 못했습니다.` };
  const typeError = pushPatch(groups, locatedType.path, typeFile.contents, typed, "타입에 필드를 추가합니다.");
  if (typeError) return { ok: false, message: typeError };

  const keepExt = projectKeepsExtensions(files);
  for (const wire of wires) {
    const file = files.find((item) => item.path === wire.path);
    if (!file) return { ok: false, message: `${wire.path} 파일을 읽지 못했습니다.` };
    const spec = relativeSpec(wire.path, helperPath, keepExt);
    const connected = connectFunction(file.contents, wire.name, helper, source, spec, style);
    if (connected === null) {
      return { ok: false, message: `${wire.name}은 한 줄로 금액을 반환할 때만 연결합니다. 함수 전체를 바꾸지 않습니다.` };
    }
    const wireError = pushPatch(groups, wire.path, file.contents, connected, "기존 함수가 새 모듈을 호출하게 바꿉니다.");
    if (wireError) return { ok: false, message: wireError };
  }

  const numericWire = wires.find((wire) => !/return\s+String\s*\(/.test(wire.fn.body)) ?? wires[0];
  if (!numericWire) return { ok: false, message: "연결할 함수가 없습니다." };
  const call = `${numericWire.name}({ ${source}: ${formatNumber(base)}, ${field}: ${formatNumber(rate)} })`;
  const needle = `${call} !== ${formatNumber(expected)}`;
  const preserve = `${numericWire.name}({ ${source}: ${formatNumber(base)} }) !== ${formatNumber(base)}`;
  const testFile = findTestFile(files, wireNames);
  let testPath = testFile?.path ?? null;
  if (testFile) {
    const asserted = testFile.contents.includes(needle) ? testFile.contents : insertAssertion(testFile.contents, needle, styleOf(testFile));
    const testError = pushPatch(groups, testFile.path, testFile.contents, asserted, "기존 검사를 유지하고 새 경우를 추가합니다.");
    if (testError) return { ok: false, message: testError };
  } else if (numericWire) {
    testPath = testPathFor(numericWire.path);
    if (files.some((file) => file.path === testPath)) {
      return { ok: false, message: `${testPath}가 이미 있어 테스트 파일을 덮어쓰지 않습니다.` };
    }
    groups.push({
      path: testPath,
      reason: "기존 금액과 세율 경우를 함께 검사합니다.",
      created: true,
      base: "",
      next: renderTest({
        style,
        spec: relativeSpec(testPath, numericWire.path, keepExt),
        name: numericWire.name,
        preserve,
        needle,
      }),
      hunk: null,
    });
  }

  if (!groups.length) return { ok: false, message: "바꿀 부분이 없습니다." };

  const preview = integrateMultiFile(new Map(files.map((file) => [file.path, file.contents])), groups);
  if (preview.conflict) return { ok: false, message: preview.conflict.message };
  const dependency = reviewDependencyChange(files, [...preview.files].map(([path, contents]) => ({ path, contents })));
  if (dependency.approvalRequired) return { ok: false, message: dependency.message };

  const runMatch = request.match(/실행\s+`([^`]+)`/);
  const fallback = testPath && /\.(js|mjs|cjs)$/.test(testPath) ? `node ${testPath}` : testPath ? `node ${testPath}` : "";
  const requested = runMatch?.[1]?.trim() ?? "";
  const command = commandAllowed(requested) ? requested : fallback;
  if (!commandAllowed(command)) return { ok: false, message: "테스트 명령이 허용된 실행이 아닙니다." };

  const related = [
    ...new Set([locatedType.path, helperPath, ...wires.map((wire) => wire.path), ...(testPath ? [testPath] : []), ...neighborPaths(files, [locatedType.path, ...wires.map((wire) => wire.path)])]),
  ];
  const targets = groups.map((group) => group.path);
  const created = groups.filter((group) => group.created).map((group) => group.path);
  const patched = groups.filter((group) => !group.created).map((group) => group.path);
  return {
    ok: true,
    plan: {
      summary: [created.length ? `${created.join(", ")}를 추가합니다.` : "", patched.length ? `${patched.join(", ")}의 필요한 부분만 바꿉니다.` : ""]
        .filter(Boolean)
        .join(" "),
      requirements: [
        `${typeName}에 선택 필드 ${field}를 추가한다`,
        `${helper}는 ${source}에 세율을 곱한다`,
        `${wireNames.join(", ")}가 ${helper}를 호출한다`,
        `세율이 없으면 기존 금액을 유지한다`,
        `${field}가 ${formatNumber(rate)}이면 ${formatNumber(expected)}이다`,
      ],
      analysis,
      related,
      targets,
      groups,
      command,
      helper,
      field,
      source,
      typePath: locatedType.path,
      testPath,
      wires: wires.map((wire) => ({ name: wire.name, path: wire.path })),
      preserve: testFile?.contents.includes(preserve) || !testFile ? preserve : null,
      dependency,
    },
  };
}

export function applyFileGroup(
  current: string | null,
  group: MultiFileGroup,
): { ok: true; next: string } | { ok: false; message: string } {
  if (group.created) {
    if (current !== null) return { ok: false, message: "같은 이름의 파일이 이미 있어 만들지 않았습니다." };
    return { ok: true, next: group.next };
  }
  if (current === null) return { ok: false, message: `${group.path} 파일이 없습니다.` };
  if (current !== group.base) return { ok: false, message: "수정 전에 파일 내용이 바뀌어 적용하지 않았습니다." };
  if (!group.hunk || !group.hunk.find || group.hunk.find === current) {
    return { ok: false, message: `${group.path}는 일부만 고치지 못해 전체를 덮어쓰지 않습니다.` };
  }
  if (splitCount(current, group.hunk.find) !== 1) {
    return { ok: false, message: `${group.path}에서 바꿀 위치를 한 곳으로 확인하지 못했습니다.` };
  }
  const next = replaceOnce(current, group.hunk.find, group.hunk.replace);
  if (next !== group.next) return { ok: false, message: `${group.path} 수정 결과가 계획과 다릅니다.` };
  return { ok: true, next };
}

export function integrateMultiFile(
  files: Map<string, string>,
  groups: MultiFileGroup[],
): { files: Map<string, string>; applied: string[]; conflict: { path: string; message: string } | null } {
  const next = new Map(files);
  const applied: string[] = [];
  for (const group of groups) {
    const judged = applyFileGroup(next.get(group.path) ?? null, group);
    if (!judged.ok) return { files: next, applied, conflict: { path: group.path, message: judged.message } };
    next.set(group.path, judged.next);
    applied.push(group.path);
  }
  return { files: next, applied, conflict: null };
}

export function neighborPaths(files: ProjectSource[], seeds: string[]): string[] {
  const map = new Map(files.map((file) => [file.path, file.contents]));
  const keep = new Set<string>();
  for (const seed of seeds) {
    for (const spec of relativeImports(map.get(seed) ?? "")) {
      const resolved = resolveRelative(seed, spec, map);
      if (resolved) keep.add(resolved);
    }
    for (const [path, contents] of map) {
      for (const spec of relativeImports(contents)) {
        if (resolveRelative(path, spec, map) === seed) keep.add(path);
      }
    }
  }
  return [...keep];
}

export function reviewDependencyChange(before: ProjectSource[], after: ProjectSource[]): DependencyReview {
  const declared = declaredPackages(before);
  const previous = new Set(collectBarePackages(before));
  const newPackages = collectBarePackages(after).filter((name) => !previous.has(name) && !declared.has(name));
  const lockfileChanged = lockText(before) !== lockText(after);
  const approvalRequired = newPackages.length > 0;
  const message = approvalRequired
    ? `새 패키지 ${newPackages.join(", ")}는 승인이 필요합니다. 설치하지 않았습니다.`
    : lockfileChanged
      ? "lockfile이 바뀌었습니다."
      : "기존 의존성만 사용합니다.";
  return { newPackages, lockfileChanged, approvalRequired, message };
}

export function linkProblems(files: ProjectSource[], plan: MultiFilePlan): string[] {
  const map = new Map(files.map((file) => [file.path, file.contents]));
  const problems: string[] = [];
  const defs = locateHelpers(files, plan.helper);
  if (defs.length !== 1) problems.push(`${plan.helper} 정의가 ${defs.length}곳입니다.`);
  const typeBody = map.get(plan.typePath) ?? "";
  if (!new RegExp(`\\b${plan.field}\\b`).test(typeBody)) problems.push(`${plan.typePath}에 ${plan.field}가 없습니다.`);
  for (const wire of plan.wires) {
    const body = map.get(wire.path) ?? "";
    if (!body.includes(`${plan.helper}(`)) problems.push(`${wire.path}가 ${plan.helper}를 호출하지 않습니다.`);
  }
  if (plan.preserve) {
    const testBody = plan.testPath ? (map.get(plan.testPath) ?? "") : [...map.values()].join("\n");
    if (!testBody.includes(plan.preserve)) problems.push("기존 금액 검사가 없습니다.");
  }
  for (const [path, contents] of map) {
    if (!/\.(js|mjs|cjs|ts|tsx)$/.test(path)) continue;
    for (const spec of relativeImports(contents)) {
      if (!resolveRelative(path, spec, map)) problems.push(`${path}의 ${spec}를 찾지 못했습니다.`);
    }
  }
  const declared = declaredPackages(files);
  for (const name of collectBarePackages(files)) {
    if (!declared.has(name)) problems.push(`${name}는 package.json에 없습니다.`);
  }
  for (const group of plan.groups) {
    if (!group.created) continue;
    for (const [path, contents] of map) {
      if (path !== group.path && contents.trim() === group.next.trim()) problems.push(`${group.path}와 ${path}의 내용이 같습니다.`);
    }
  }
  return problems;
}

export function syntaxDiagnostics(files: ProjectSource[]): string[] {
  const problems: string[] = [];
  for (const file of files) {
    if (!/\.(js|mjs|cjs|ts|tsx)$/.test(file.path)) continue;
    const kind = /\.tsx?$/.test(file.path) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    const source = ts.createSourceFile(file.path, file.contents, ts.ScriptTarget.ES2022, true, kind);
    const parseDiagnostics = (source as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics;
    for (const diagnostic of parseDiagnostics ?? []) {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, " ");
      const line = source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1;
      problems.push(`${file.path}:${line} ${message}`);
    }
  }
  return problems;
}

function pushPatch(groups: MultiFileGroup[], path: string, before: string, after: string, reason: string): string | null {
  if (before === after) return null;
  const hunk = uniqueHunk(before, after);
  if (!hunk) return `${path}는 일부만 고치지 못해 전체를 덮어쓰지 않습니다.`;
  groups.push({ path, reason, created: false, base: before, next: after, hunk });
  return null;
}

function renderModule(input: {
  path: string;
  style: Style;
  helper: string;
  param: string;
  typeName: string;
  typeSpec: string;
  field: string;
  source: string;
  typescript: boolean;
}): string {
  const end = input.style.semi ? ";" : "";
  const quote = input.style.quote;
  const indent = input.style.indent || "  ";
  const rate = `const rate = ${input.param}.${input.field} ?? 0${end}`;
  const value = `return ${input.param}.${input.source} * rate${end}`;
  if (input.typescript && input.style.moduleKind === "esm") {
    return [
      `import type { ${input.typeName} } from ${quote}${input.typeSpec}${quote}${end}`,
      "",
      `export function ${input.helper}(${input.param}: ${input.typeName}): number {`,
      `${indent}${rate}`,
      `${indent}${value}`,
      "}",
      "",
    ].join("\n");
  }
  if (input.style.moduleKind === "esm") {
    return [
      `import { ${input.typeName} } from ${quote}${input.typeSpec}${quote}${end}`,
      "",
      "/**",
      ` * @param {${input.typeName}} ${input.param}`,
      " */",
      `export function ${input.helper}(${input.param}) {`,
      `${indent}${rate}`,
      `${indent}${value}`,
      "}",
      "",
    ].join("\n");
  }
  return [
    "/**",
    ` * @param {import(${quote}${input.typeSpec}${quote}).${input.typeName}} ${input.param}`,
    " */",
    `function ${input.helper}(${input.param}) {`,
    `${indent}${rate}`,
    `${indent}${value}`,
    "}",
    "",
    `module.exports = { ${input.helper} }${end}`,
    "",
  ].join("\n");
}

function renderTest(input: { style: Style; spec: string; name: string; preserve: string; needle: string }): string {
  const end = input.style.semi ? ";" : "";
  const quote = input.style.quote;
  const indent = input.style.indent || "  ";
  const load =
    input.style.moduleKind === "cjs"
      ? `const { ${input.name} } = require(${quote}${input.spec}${quote})${end}`
      : `import { ${input.name} } from ${quote}${input.spec}${quote}${end}`;
  const check = (needle: string) =>
    [`if (${needle}) {`, `${indent}console.error(${quote}expected${quote})${end}`, `${indent}process.exit(1)${end}`, "}"].join("\n");
  return [load, "", check(input.preserve), "", check(input.needle), "", `console.log(${quote}ok${quote})${end}`, ""].join("\n");
}

function connectFunction(contents: string, name: string, helper: string, source: string, spec: string, style: Style): string | null {
  const fn = findFunctions(contents).find((item) => item.name === name);
  if (!fn) return null;
  const param = fn.params[0] ?? "";
  if (!isIdent(param)) return null;
  if (fn.body.includes(`${helper}(`)) return contents;
  if ((fn.body.match(/return\b/g) ?? []).length !== 1) return null;
  const rewritten = rewriteReturn(fn.body, param, source, helper);
  if (rewritten === null) return null;
  const next = contents.slice(0, fn.bodyStart) + rewritten + contents.slice(fn.bodyEnd);
  return ensureImport(next, helper, spec, style);
}

function rewriteReturn(body: string, param: string, source: string, helper: string): string | null {
  const wrapped = new RegExp(`return\\s+String\\(\\s*${param}\\.${source}\\s*\\)(\\s*;)?`);
  const plain = new RegExp(`return\\s+${param}\\.${source}(\\s*;)?`);
  const wrappedMatch = wrapped.exec(body);
  if (wrappedMatch && splitCount(body, wrappedMatch[0]) === 1) {
    const end = wrappedMatch[1] ?? "";
    return body.replace(wrappedMatch[0], `return String(${param}.${source} + ${helper}(${param}))${end}`);
  }
  const plainMatch = plain.exec(body);
  if (plainMatch && splitCount(body, plainMatch[0]) === 1) {
    const end = plainMatch[1] ?? "";
    return body.replace(plainMatch[0], `return ${param}.${source} + ${helper}(${param})${end}`);
  }
  return null;
}

function ensureImport(contents: string, helper: string, spec: string, style: Style): string {
  const line = importLine(helper, spec, style);
  if (style.moduleKind === "cjs") {
    const found = findNamedRequire(contents, spec);
    if (found) {
      if (found.names.includes(helper)) return contents;
      return replaceOnce(contents, found.namesText, `${found.namesText}, ${helper}`);
    }
  } else {
    const found = findNamedImport(contents, spec);
    if (found) {
      if (found.names.includes(helper)) return contents;
      return replaceOnce(contents, found.namesText, `${found.namesText}, ${helper}`);
    }
  }
  if (contents.includes(line)) return contents;
  const lines = contents.split("\n");
  let last = -1;
  lines.forEach((item, index) => {
    if (/^\s*(?:const|let|var)\s.+require\(/.test(item) || /^\s*import\s/.test(item)) last = index;
  });
  if (last >= 0) {
    lines.splice(last + 1, 0, line);
    return lines.join("\n");
  }
  const fnAt = lines.findIndex((item) => /^\s*(?:export\s+)?(?:async\s+)?function\s/.test(item));
  if (fnAt >= 0) {
    lines.splice(fnAt, 0, line, "");
    return lines.join("\n");
  }
  return `${line}\n${contents}`;
}

function importLine(helper: string, spec: string, style: Style): string {
  const end = style.semi ? ";" : "";
  const quoted = `${style.quote}${spec}${style.quote}`;
  if (style.moduleKind === "cjs") return `const { ${helper} } = require(${quoted})${end}`;
  return `import { ${helper} } from ${quoted}${end}`;
}

function findNamedRequire(contents: string, spec: string): { namesText: string; names: string[] } | null {
  for (const match of contents.matchAll(/const\s*\{([^}]+)\}\s*=\s*require\(\s*(['"])([^'"]+)\2\s*\)/g)) {
    if (match[3] !== spec) continue;
    const namesText = match[1] ?? "";
    return { namesText, names: namesText.split(",").map((name) => name.trim()).filter(Boolean) };
  }
  return null;
}

function findNamedImport(contents: string, spec: string): { namesText: string; names: string[] } | null {
  for (const match of contents.matchAll(/import\s+(?!type\b)\{([^}]+)\}\s+from\s+(['"])([^'"]+)\2/g)) {
    if (match[2] !== spec && match[3] !== spec) continue;
    const namesText = match[1] ?? "";
    return { namesText, names: namesText.split(",").map((name) => name.trim()).filter(Boolean) };
  }
  return null;
}

function insertAssertion(contents: string, needle: string, style: Style): string {
  if (contents.includes(needle)) return contents;
  const end = style.semi ? ";" : "";
  const indent = style.indent || "  ";
  const block = [
    `if (${needle}) {`,
    `${indent}console.error(${style.quote}expected ${needle.split("!==")[1]?.trim() ?? ""}${style.quote})${end}`,
    `${indent}process.exit(1)${end}`,
    "}",
    "",
  ].join("\n");
  const log = /^console\.log\(.+\);?$/m.exec(contents);
  if (log && log.index !== undefined && splitCount(contents, log[0]) === 1) {
    return contents.slice(0, log.index) + block + contents.slice(log.index);
  }
  return `${contents.replace(/\s*$/, "")}\n${block}`;
}

function insertJsDocField(contents: string, typeName: string, field: string): string | null {
  const match = new RegExp(`\\/\\*\\*[\\s\\S]*?@typedef\\s+\\{Object\\}\\s+${typeName}\\b[\\s\\S]*?\\*\\/`).exec(contents);
  if (!match || match.index === undefined) return null;
  const block = match[0];
  if (new RegExp(`@property\\s+\\{[^}]+\\}\\s+\\[?${field}\\b`).test(block)) return contents;
  const next = block.replace(/\n[ \t]*\*\/$/, `\n * @property {number} [${field}]\n */`);
  if (next === block) return null;
  return contents.slice(0, match.index) + next + contents.slice(match.index + block.length);
}

function insertTsField(contents: string, typeName: string, field: string): string | null {
  const match = new RegExp(`((?:export\\s+)?type\\s+${typeName}\\s*=\\s*\\{)([\\s\\S]*?)(\\n\\})`).exec(contents);
  if (!match || match.index === undefined) return null;
  const body = match[2] ?? "";
  if (new RegExp(`\\b${field}\\s*\\??:`).test(body)) return contents;
  const indent = body.match(/\n([ \t]+)/)?.[1] ?? "  ";
  const filled = `${body}${body.endsWith("\n") ? "" : "\n"}${indent}${field}?: number;`;
  const next = `${match[1] ?? ""}${filled}${match[3] ?? ""}`;
  return contents.slice(0, match.index) + next + contents.slice(match.index + match[0].length);
}

function findType(files: ProjectSource[], typeName: string): { path: string; kind: "jsdoc" | "ts" } | null {
  for (const file of files) {
    if (new RegExp(`@typedef\\s+\\{Object\\}\\s+${typeName}\\b`).test(file.contents)) return { path: file.path, kind: "jsdoc" };
    if (new RegExp(`(?:export\\s+)?type\\s+${typeName}\\s*=`).test(file.contents)) return { path: file.path, kind: "ts" };
  }
  return null;
}

function locateFunction(files: ProjectSource[], name: string): { path: string; fn: Fn } | { error: string } | null {
  const hits: Array<{ path: string; fn: Fn }> = [];
  for (const file of files) {
    if (!/\.(js|mjs|cjs|ts|tsx)$/.test(file.path)) continue;
    const fn = findFunctions(file.contents).find((item) => item.name === name);
    if (fn) hits.push({ path: file.path, fn });
  }
  if (hits.length > 1) return { error: `${name} 함수가 여러 파일에 있습니다.` };
  return hits[0] ?? null;
}

function locateHelpers(files: ProjectSource[], name: string): string[] {
  const hits: string[] = [];
  for (const file of files) {
    if (!/\.(js|mjs|cjs|ts|tsx)$/.test(file.path)) continue;
    if (findFunctions(file.contents).some((item) => item.name === name)) hits.push(file.path);
  }
  return hits;
}

function findFunctions(contents: string): Fn[] {
  const found: Fn[] = [];
  for (const match of contents.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?::\s*[^{]+)?\{/g)) {
    const brace = (match.index ?? 0) + match[0].length - 1;
    const end = closeBrace(contents, brace);
    if (end < 0) continue;
    const params = (match[2] ?? "")
      .split(",")
      .map((param) => param.trim().split(/[:\s=]/)[0] ?? "")
      .filter(Boolean);
    found.push({
      name: match[1] ?? "",
      params,
      bodyStart: brace + 1,
      bodyEnd: end,
      body: contents.slice(brace + 1, end),
    });
  }
  return found;
}

function closeBrace(text: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let index = open; index < text.length; index += 1) {
    const ch = text[index];
    if (quote) {
      if (ch === "\\") {
        index += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function findTestFile(files: ProjectSource[], names: string[]): ProjectSource | null {
  const tests = files.filter((file) => /\.(test|spec)\.(js|mjs|cjs|ts|tsx)$/.test(file.path));
  return tests.find((file) => names.some((name) => file.contents.includes(name))) ?? tests[0] ?? null;
}

function testPathFor(sourcePath: string): string {
  const swapped = sourcePath.replace(/\.(tsx|ts|mjs|cjs|js)$/, ".test.js");
  return swapped === sourcePath ? `${sourcePath}.test.js` : swapped;
}

function detectStyle(contents: string, path: string): Style {
  const semi = /;\s*$/m.test(contents);
  const doubles = (contents.match(/"/g) ?? []).length;
  const singles = (contents.match(/'/g) ?? []).length;
  const quote = singles > doubles ? "'" : '"';
  const indent = contents.match(/\n([ \t]+)(?=\S)/)?.[1] ?? "  ";
  const moduleKind = /module\.exports|\brequire\(/.test(contents) ? "cjs" : /\bexport\s/.test(contents) || path.endsWith(".ts") || path.endsWith(".tsx") ? "esm" : "cjs";
  return { semi, quote, indent, moduleKind };
}

function styleOf(file: ProjectSource): Style {
  return detectStyle(file.contents, file.path);
}

function uniqueHunk(before: string, after: string): { find: string; replace: string } | null {
  if (before === after) return null;
  const left = before.split("\n");
  const right = after.split("\n");
  let pre = 0;
  while (pre < left.length && pre < right.length && left[pre] === right[pre]) pre += 1;
  let suf = 0;
  while (suf < left.length - pre && suf < right.length - pre && left[left.length - 1 - suf] === right[right.length - 1 - suf]) {
    suf += 1;
  }
  for (let ctx = 0; ctx <= left.length; ctx += 1) {
    const findStart = Math.max(0, pre - ctx);
    const findEnd = Math.min(left.length, left.length - suf + ctx);
    const replaceStart = Math.max(0, pre - ctx);
    const replaceEnd = Math.min(right.length, right.length - suf + ctx);
    if (findStart >= findEnd) continue;
    const find = left.slice(findStart, findEnd).join("\n");
    const replace = right.slice(replaceStart, replaceEnd).join("\n");
    if (!find || find === before) continue;
    if (splitCount(before, find) !== 1) continue;
    if (replaceOnce(before, find, replace) !== after) continue;
    return { find, replace };
  }
  return null;
}

function relativeImports(contents: string): string[] {
  const specs: string[] = [];
  for (const match of contents.matchAll(/(?:require\(\s*|from\s+|import\(\s*)['"]([^'"]+)['"]/g)) {
    const spec = match[1] ?? "";
    if (spec.startsWith(".")) specs.push(spec);
  }
  return specs;
}

function importSpecifiers(contents: string): string[] {
  const specs: string[] = [];
  for (const match of contents.matchAll(/(?:require\(\s*|from\s+|import\(\s*)['"]([^'"]+)['"]/g)) {
    if (match[1]) specs.push(match[1]);
  }
  return specs;
}

function resolveRelative(fromPath: string, spec: string, files: Map<string, string>): string | null {
  const dir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  const raw = normalizePosix(dir ? `${dir}/${spec}` : spec);
  const candidates = [raw];
  if (!/\.(js|mjs|cjs|ts|tsx|json)$/.test(raw)) {
    for (const ext of [".js", ".ts", ".mjs", ".cjs", ".tsx", ".json"]) candidates.push(`${raw}${ext}`);
    for (const ext of [".js", ".ts", ".tsx"]) candidates.push(`${raw}/index${ext}`);
  }
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

function relativeSpec(fromPath: string, toPath: string, keepExt: boolean): string {
  const fromDir = fromPath.includes("/") ? fromPath.slice(0, fromPath.lastIndexOf("/")) : "";
  const fromParts = fromDir ? fromDir.split("/") : [];
  const toParts = toPath.split("/");
  let shared = 0;
  while (shared < fromParts.length && shared < toParts.length && fromParts[shared] === toParts[shared]) shared += 1;
  const up = Array<string>(fromParts.length - shared).fill("..");
  let spec = [...up, ...toParts.slice(shared)].join("/");
  if (!spec.startsWith(".")) spec = `./${spec}`;
  if (!keepExt) spec = spec.replace(/\.(tsx|ts|mjs|cjs|js)$/, "");
  return spec;
}

function projectKeepsExtensions(files: ProjectSource[]): boolean {
  for (const file of files) {
    for (const spec of relativeImports(file.contents)) {
      if (/\.(tsx|ts|mjs|cjs|js)$/.test(spec)) return true;
    }
  }
  return false;
}

function declaredPackages(files: ProjectSource[]): Set<string> {
  const file = files.find((item) => item.path === "package.json");
  if (!file) return new Set();
  try {
    const parsed = JSON.parse(file.contents) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      optionalDependencies?: Record<string, string>;
    };
    return new Set([
      ...Object.keys(parsed.dependencies ?? {}),
      ...Object.keys(parsed.devDependencies ?? {}),
      ...Object.keys(parsed.peerDependencies ?? {}),
      ...Object.keys(parsed.optionalDependencies ?? {}),
    ]);
  } catch {
    return new Set();
  }
}

function collectBarePackages(files: ProjectSource[]): string[] {
  const found = new Set<string>();
  for (const file of files) {
    if (!/\.(js|mjs|cjs|ts|tsx)$/.test(file.path)) continue;
    for (const spec of importSpecifiers(file.contents)) {
      const name = packageName(spec);
      if (name) found.add(name);
    }
  }
  return [...found];
}

function packageName(spec: string): string | null {
  if (!spec || spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) return null;
  if (BUILTINS.has(spec)) return null;
  if (spec.startsWith("@")) {
    const [scope, name] = spec.split("/");
    if (!scope || !name) return null;
    const full = `${scope}/${name}`;
    return BUILTINS.has(full) ? null : full;
  }
  const base = spec.split("/")[0] ?? "";
  if (!base || BUILTINS.has(base)) return null;
  return base;
}

function lockText(files: ProjectSource[]): string {
  return LOCKFILES.map((path) => files.find((file) => file.path === path)?.contents ?? "").join("\n");
}

function normalizePosix(value: string): string {
  const parts: string[] = [];
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}

function commandAllowed(command: string): boolean {
  const text = command.trim();
  if (!/^(node|python|py|npm|npx)(\s|$)/i.test(text)) return false;
  const bare = text.replace(/"([^"]*)"|'([^']*)'/g, " ");
  return !/[|&;<>`$]/.test(bare) && !bare.includes("..");
}

function safePath(value: string): string | null {
  const path = value.trim().replace(/\\/g, "/");
  if (!path || path.startsWith("/") || path.includes("..")) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,120}$/.test(path)) return null;
  return path;
}

function isIdent(value: string): boolean {
  return /^[A-Za-z_$][\w$]*$/.test(value);
}

function formatNumber(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(value);
}

function splitCount(contents: string, find: string): number {
  if (!find) return 0;
  return contents.split(find).length - 1;
}

function replaceOnce(contents: string, find: string, replace: string): string {
  const index = contents.indexOf(find);
  if (index < 0) return contents;
  return contents.slice(0, index) + replace + contents.slice(index + find.length);
}

/**
 * In-process hand-off from the `code.plan_multi_file` tool to the executor that called it.
 * The tool result stays a summary; the file contents of a plan never go into tool output or events.
 */
export const multiFilePlanHandoff = new Map<string, MultiFilePlan>();

/** A package named in the request that the project does not declare. Null when none is requested. */
export function reviewRequestedPackage(request: string, files: ProjectSource[]): DependencyReview | null {
  const match = request.match(/패키지\s+([A-Za-z0-9@/_.-]+)/);
  const name = match ? packageName(match[1] ?? "") : null;
  if (!name) return null;
  const declared = declaredPackages(files).has(name);
  return {
    newPackages: declared ? [] : [name],
    lockfileChanged: false,
    approvalRequired: !declared,
    message: declared
      ? "요청한 패키지는 이미 있습니다."
      : `새 패키지 ${name}는 승인이 필요합니다. package.json과 lockfile은 바꾸지 않았습니다.`,
  };
}

/** Added/removed line counts between two versions of a file (LCS on lines, bounded for large files). */
export function lineDiffStats(before: string, after: string): { added: number; removed: number } {
  if (before === after) return { added: 0, removed: 0 };
  const a = before === "" ? [] : before.split("\n");
  const b = after === "" ? [] : after.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const left = a.slice(start, endA);
  const right = b.slice(start, endB);
  if (left.length * right.length > 4_000_000) return { added: right.length, removed: left.length };
  const table: number[][] = Array.from({ length: left.length + 1 }, () => new Array<number>(right.length + 1).fill(0));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      table[i]![j] = left[i] === right[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const common = table[0]![0]!;
  return { added: right.length - common, removed: left.length - common };
}
