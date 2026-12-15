/**
 * Launch smoke: process start only. It does not prove the user's task can be done.
 * Default does not spawn a GUI. Pass spawnProbe or confirmLaunch from the caller.
 */
import type { LaunchSmokeResult } from "@/lib/action-platform/software/types";

export async function launchSmokeTest(input: {
  executablePath: string | null;
  confirmLaunch: boolean;
  spawnProbe?: (exe: string) => Promise<{ started: boolean; detail: string }>;
}): Promise<LaunchSmokeResult> {
  if (!input.confirmLaunch) {
    return {
      attempted: false,
      ok: false,
      detail: "launch smoke not approved — install does not imply the app was started",
    };
  }
  if (!input.executablePath) {
    return {
      attempted: false,
      ok: false,
      detail: "executable path unknown — launch not claimed",
    };
  }
  if (!input.spawnProbe) {
    return {
      attempted: false,
      ok: false,
      detail: "no launch probe injected and GUI auto-start is disabled",
    };
  }
  const ran = await input.spawnProbe(input.executablePath);
  return {
    attempted: true,
    ok: ran.started,
    detail: ran.started ? ran.detail : `launch_failed: ${ran.detail}`,
  };
}
