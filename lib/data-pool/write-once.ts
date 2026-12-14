import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Raw / original layer law: never overwrite an existing byte envelope.
 * Uses O_EXCL (`wx`) so a race cannot silently replace the original.
 */
export async function writeOnceFile(file: string, data: string | Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await writeFile(file, data, { flag: "wx" });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      throw new Error(`write_once_violation:${path.basename(file)}`);
    }
    throw error;
  }
}

export async function writeOnceJson(file: string, value: unknown): Promise<void> {
  await writeOnceFile(file, `${JSON.stringify(value, null, 2)}\n`);
}

export function isWriteOnceViolation(error: unknown): boolean {
  return error instanceof Error && error.message.startsWith("write_once_violation:");
}
