/**
 * Honest readiness check for Hub PG dual-write (081–083).
 * Never prints secret values.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

function loadEnvFile(filename: string) {
  const envPath = path.join(process.cwd(), filename);
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value === "[SENSITIVE]") continue;
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvFile(".env.local");
loadEnvFile(".env.vercel.production");

function projectRefFromUrl(url: string | undefined): string | null {
  if (!url) return null;
  const m = url.match(/https:\/\/([a-z0-9]+)\.supabase\.co/i);
  return m?.[1] ?? null;
}

async function main(): Promise<void> {
  const token = process.env.SUPABASE_ACCESS_TOKEN?.trim();
  const serviceRole = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || process.env.SUPABASE_URL?.trim();
  const projectRef = process.env.SUPABASE_PROJECT_REF?.trim() ?? projectRefFromUrl(url);

  console.log("=== Hub PG readiness (081–083) ===");
  console.log(`access_token: ${token ? "present" : "missing"}`);
  console.log(`service_role: ${serviceRole ? "present" : "missing"}`);
  console.log(`project_ref: ${projectRef ?? "missing"}`);

  if (!token || !projectRef) {
    console.log("result: SKIP — need SUPABASE_ACCESS_TOKEN + project ref");
    process.exit(2);
  }

  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json()) as { status?: string; message?: string };
  const status = body.status ?? "unknown";
  console.log(`project_status: ${status}`);

  if (status === "INACTIVE") {
    console.log("result: BLOCKED — project INACTIVE (often unpaid invoices); file SSOT remains");
    process.exit(3);
  }
  if (status !== "ACTIVE" && status !== "ACTIVE_HEALTHY") {
    console.log(`result: BLOCKED — unexpected status ${status}; file SSOT remains`);
    process.exit(3);
  }
  if (!serviceRole) {
    console.log("result: PARTIAL — DB reachable but SERVICE_ROLE missing; dual-write stays off");
    process.exit(4);
  }
  console.log("result: READY — run: npm run db:apply:hub");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
