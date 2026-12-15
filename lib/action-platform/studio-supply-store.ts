import { listProjectFiles, writeProjectFile } from "@/lib/action-platform/studio";
import {
  STUDIO_SUPPLY_KINDS,
  STUDIO_SUPPLY_LABEL,
  buildStudioSupply,
  studioSupplyPath,
  validateStudioSupply,
  type StudioSupplySlot,
} from "@/lib/action-platform/studio-supply";

export async function receiveStudioSupply(projectId: string, utterance: string): Promise<{ supply: ReturnType<typeof buildStudioSupply>; path: string }> {
  const supply = buildStudioSupply(utterance);
  const errors = validateStudioSupply(supply);
  if (errors.length) throw new Error(errors.join(" "));
  const path = studioSupplyPath(supply);
  await writeProjectFile(projectId, path, `${JSON.stringify(supply, null, 2)}\n`);
  return { supply, path };
}

export async function readStudioSupply(projectId: string): Promise<StudioSupplySlot[]> {
  const files = await listProjectFiles(projectId);
  return STUDIO_SUPPLY_KINDS.map((kind) => {
    const file = files.find((item) => {
      if (kind === "action") return item.path === "action.json";
      if (kind === "data") return item.path.startsWith("data/");
      if (kind === "knowledge") return item.path.startsWith("knowledge/");
      if (kind === "workflow") return item.path === "workflow.json";
      return item.path === "verification.json";
    });
    let name: string | null = null;
    if (file) {
      try {
        name = String((JSON.parse(file.contents) as { name?: string }).name ?? "");
      } catch {
        name = null;
      }
    }
    return { kind, label: STUDIO_SUPPLY_LABEL[kind], present: Boolean(file), path: file?.path ?? null, name };
  });
}
