/**
 * Phase 2 — deterministic schema ranking for Hub Discovery.
 * Scores Manifest I/O against IntentPlan Needs/outputs — never invents Action ids.
 */
import type { IntentPlan } from "@/lib/action-platform/discovery";
import type { ActionManifest } from "@/lib/action-platform/types";

const OUTPUT_ALIASES: Record<string, string[]> = {
  xlsx: ["xlsx", "fileName", "report_file", "artifact", "excel"],
  image: ["image", "png", "svg", "imagePath", "artifactPath", "drawing"],
  table: ["table", "rows", "rowCount", "columns"],
  stats: ["charCount", "wordCount", "sentenceCount", "stats"],
  quotes_or_table: ["companies", "quotes", "rowCount", "fileName"],
  price_table: ["rows", "lowest", "fileName", "rowCount"],
  financial_metrics: ["value", "metricId", "facts"],
  brief: ["report_file", "fileName", "summary"],
  analysis: ["accepted", "result", "fileName"],
  /** Narrow — never alias to fileName/accepted (false Discovery hits). */
  artifact: ["artifact"],
  shutdown_ack: ["accepted", "status", "dryRun"],
};

function outputKeys(action: ActionManifest): string[] {
  return Object.keys(action.outputSchema.properties ?? {});
}

function inputKeys(action: ActionManifest): string[] {
  return Object.keys(action.inputSchema.properties ?? {});
}

/** Score how well an Action's schemas satisfy Intent outputs/constraints. */
export function scoreSchemaAgainstIntent(
  intent: IntentPlan,
  action: ActionManifest,
): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;
  const outs = new Set(outputKeys(action).map((k) => k.toLowerCase()));
  const effects = action.effects.map((e) => e.toLowerCase()).join(" ");
  const tags = action.tags.map((t) => t.toLowerCase());

  for (const wanted of intent.outputs) {
    const aliases = OUTPUT_ALIASES[wanted] ?? [wanted];
    const hit = aliases.some(
      (alias) =>
        outs.has(alias.toLowerCase()) ||
        effects.includes(alias.toLowerCase()) ||
        tags.includes(alias.toLowerCase()),
    );
    if (hit) {
      score += 5;
      reasons.push(`schema_out:${wanted}`);
    } else if (wanted === "xlsx" && (tags.includes("xlsx") || tags.includes("excel"))) {
      score += 4;
      reasons.push("schema_out:xlsx_tag");
    } else if (wanted === "image" && (tags.includes("image") || tags.includes("paint") || tags.includes("drawing"))) {
      score += 4;
      reasons.push("schema_out:image_tag");
    }
  }

  const inns = new Set(inputKeys(action).map((k) => k.toLowerCase()));
  for (const key of Object.keys(intent.constraints)) {
    const normalized = key.toLowerCase().replace(/_/g, "");
    if (
      [...inns].some((k) => k.includes(normalized) || normalized.includes(k)) ||
      (key === "subject" && (inns.has("subject") || inns.has("prompt") || inns.has("object"))) ||
      (key === "color" && inns.has("color")) ||
      (key === "application_class" && (inns.has("application") || tags.includes("desktop") || tags.includes("paint")))
    ) {
      score += 2;
      reasons.push(`schema_in:${key}`);
    }
  }

  // Artifact evidence boost only when an output already matched (avoid false hits).
  if (
    reasons.some((r) => r.startsWith("schema_out:")) &&
    action.evidence.required.includes("artifact_sha256")
  ) {
    score += 1;
    reasons.push("schema_evidence:artifact");
  }

  return { score, reasons: [...new Set(reasons)] };
}

/** Pairwise producer→consumer overlap for composition ranking boost. */
export function scoreProducerConsumerSchema(
  producer: ActionManifest,
  consumer: ActionManifest,
): { score: number; overlap: string[] } {
  const out = new Set(outputKeys(producer));
  const inn = inputKeys(consumer);
  const overlap = inn.filter((key) => out.has(key));
  if (overlap.length > 0) return { score: overlap.length * 3, overlap };
  const producesFile = producer.effects.some((e) => /xlsx|file|artifact|image|png/i.test(e));
  const consumes = consumer.effects.some((e) => /analy|report|xlsx|write|verify/i.test(e));
  if (producesFile && consumes) return { score: 2, overlap: ["artifact"] };
  return { score: 0, overlap: [] };
}
