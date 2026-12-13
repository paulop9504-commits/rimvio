import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = {
  ...process.env,
  RIMVIO_DESKTOP_MODE: "studio",
  RIMVIO_ENV: process.env.RIMVIO_ENV || "desktop",
  RIMVIO_DESKTOP_URL: process.env.RIMVIO_DESKTOP_URL || "http://127.0.0.1:3000/platform/studio",
};

const child = spawn("npx", ["electron", "."], {
  cwd: root,
  env,
  stdio: "inherit",
  shell: true,
});

child.on("exit", (code) => process.exit(code ?? 0));
