/**
 * Phase 1 — validate Electron macOS packaging config (runs on any host).
 * Does not claim a macOS DMG was produced or that macos-local Actions work.
 */
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const errors = [];

function fail(msg) {
  errors.push(msg);
}

if (!pkg.scripts?.["dist:win"] || !String(pkg.scripts["dist:win"]).includes("--win nsis")) {
  fail("dist:win must keep Windows NSIS");
}
if (!pkg.scripts?.["dist:mac"] || !String(pkg.scripts["dist:mac"]).includes("--mac")) {
  fail("dist:mac must invoke electron-builder --mac");
}
if (pkg.scripts?.dist !== "npm run dist:win") {
  fail("dist must alias dist:win so Windows default is unchanged");
}

const mac = pkg.build?.mac;
if (!mac) fail("build.mac missing");
else {
  const targets = mac.target || [];
  const names = targets.map((t) => (typeof t === "string" ? t : t.target));
  if (!names.includes("dmg")) fail("build.mac must include dmg");
  if (!names.includes("zip")) fail("build.mac must include zip");
  const arches = new Set();
  for (const t of targets) {
    if (t && typeof t === "object" && Array.isArray(t.arch)) {
      for (const a of t.arch) arches.add(a);
    }
  }
  if (!arches.has("arm64")) fail("mac targets must include arm64 (Apple Silicon)");
  if (!arches.has("x64")) fail("mac targets must include x64 (Intel — build target; live smoke TBD)");
  if (!mac.entitlements) fail("mac.entitlements required");
}

const ent = path.join(root, pkg.build?.mac?.entitlements || "build/entitlements.mac.plist");
if (!fs.existsSync(ent)) fail(`entitlements missing: ${ent}`);

const win = pkg.build?.win;
if (!win?.target?.includes?.("nsis") && !JSON.stringify(win?.target || []).includes("nsis")) {
  fail("build.win NSIS must remain");
}

if (errors.length) {
  console.error("smoke-macos-config FAIL:");
  for (const e of errors) console.error(" -", e);
  process.exit(1);
}

console.log("smoke-macos-config OK");
console.log("  win NSIS: preserved");
console.log("  mac: dmg+zip · arm64+x64 configured");
console.log("  note: DMG produce + live smoke require a macOS host");
process.exit(0);
