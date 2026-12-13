import { spawn } from "node:child_process";

/**
 * Windows Local Runtime — system.shutdown only.
 * Never interpolates user text into a shell command.
 * Never exposes a generic shell runner.
 */

export const WINDOWS_SHUTDOWN_FIXED = {
  exe: "C:\\Windows\\System32\\shutdown.exe",
  /** Graceful shutdown with delay — no /f force in MVP. */
  args: ["/s", "/t", "60"] as const,
  label: "shutdown /s /t 60",
} as const;

export type WindowsShutdownResult = {
  accepted: boolean;
  status: "dry_run" | "scheduled" | "rejected" | "unsupported_platform" | "spawn_failed";
  message: string;
  /** Always the fixed label — not user input. */
  command: typeof WINDOWS_SHUTDOWN_FIXED.label;
  dryRun: boolean;
  /** MVP never claims the machine is already powered off. */
  machinePoweredOff: false;
};

export type WindowsShutdownMode = "dry_run" | "real";

/** Resolve mode: real only with explicit allow + env gate. Default is dry_run. */
export function resolveShutdownMode(options: {
  dryRun?: boolean;
  allowRealShutdown?: boolean;
}): WindowsShutdownMode {
  if (
    options.allowRealShutdown === true &&
    process.env.RIMVIO_ALLOW_REAL_SHUTDOWN === "1" &&
    options.dryRun !== true
  ) {
    return "real";
  }
  return "dry_run";
}

function spawnFixedShutdown(): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    const child = spawn(WINDOWS_SHUTDOWN_FIXED.exe, [...WINDOWS_SHUTDOWN_FIXED.args], {
      windowsHide: true,
      shell: false,
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      resolve({ ok: false, detail: error.message });
    });
    child.on("close", (code) => {
      if (code === 0) resolve({ ok: true, detail: "shutdown scheduled" });
      else resolve({ ok: false, detail: stderr.trim() || `exit ${code ?? "unknown"}` });
    });
  });
}

/**
 * Execute fixed Windows shutdown request (or dry-run).
 * Does not verify that the PC has powered off — only command acceptance.
 */
export async function runWindowsShutdown(mode: WindowsShutdownMode): Promise<WindowsShutdownResult> {
  const command = WINDOWS_SHUTDOWN_FIXED.label;
  if (mode === "dry_run") {
    return {
      accepted: true,
      status: "dry_run",
      message:
        "Dry Run: 종료 요청이 Runtime 경로를 통과했습니다. 실제 PC는 종료되지 않았습니다. 저장되지 않은 작업이 있을 수 있습니다.",
      command,
      dryRun: true,
      machinePoweredOff: false,
    };
  }

  if (process.platform !== "win32") {
    return {
      accepted: false,
      status: "unsupported_platform",
      message: `실제 종료는 win32에서만 가능합니다 (현재: ${process.platform}).`,
      command,
      dryRun: false,
      machinePoweredOff: false,
    };
  }

  const spawned = await spawnFixedShutdown();
  if (!spawned.ok) {
    return {
      accepted: false,
      status: "spawn_failed",
      message: `종료 명령 실행 실패: ${spawned.detail}`,
      command,
      dryRun: false,
      machinePoweredOff: false,
    };
  }

  return {
    accepted: true,
    status: "scheduled",
    message:
      "종료 명령이 접수·예약되었습니다(약 60초 후). 전원 차단 완료를 확인한 것은 아닙니다. 저장되지 않은 작업이 손실될 수 있습니다. 취소: shutdown /a",
    command,
    dryRun: false,
    machinePoweredOff: false,
  };
}
