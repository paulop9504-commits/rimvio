import type { DiscoveryHit, IntentPlan } from "@/lib/action-platform/discovery";
import { schemasCompatible } from "@/lib/action-platform/composer";
import type { ActionManifest } from "@/lib/action-platform/types";
import type { ScoredHit } from "@/lib/resource-discovery/score";
import { newId } from "@/lib/action-platform/store";
import type { CompositionPlan, CompositionStep, IoMapping } from "@/lib/resource-composition/types";
import { findAlternativeResourceIds } from "@/lib/resource-composition/alternatives";
import { actionSatisfiesIntentNeeds } from "@/lib/action-platform/need-gate";

function outputKeys(action: ActionManifest): string[] {
  return Object.keys(action.outputSchema.properties ?? {});
}

function inputKeys(action: ActionManifest): string[] {
  return Object.keys(action.inputSchema.properties ?? {});
}

function isFetcher(action: ActionManifest): boolean {
  return (
    !/analy|report|write_xlsx|office/i.test(action.intent) &&
    !(action.steps.some((step) => step.type === "write_xlsx") && action.steps.length === 1)
  );
}

function exclusiveDestructive(action: ActionManifest): boolean {
  return action.permissions.some((p) => p.destructive && p.requiresConfirmation);
}

/**
 * Build a Composition DAG from Discovery hits (actions) + Hub resource hits.
 * Discovery and Composition stay separate: this module never scores candidates.
 */
export async function composeFromDiscovery(input: {
  utterance: string;
  actionHits: DiscoveryHit[];
  resourceHits?: ScoredHit[];
  maxActions?: number;
  discoverySource?: CompositionPlan["discoverySource"];
  /** P0-5 — IntentPlan for need-bound filtering */
  intent?: IntentPlan;
}): Promise<CompositionPlan> {
  const notes: string[] = [
    "Composition uses Discovery candidates only — does not invent resources.",
    "Agent executes Hub Registry Actions via Runtime; Studio sources are never opened.",
  ];
  const schemaWarnings: string[] = [];
  const steps: CompositionStep[] = [];
  const resourceHits = input.resourceHits ?? [];

  // P0-5: drop Actions that do not satisfy Intent Needs / utterance capability
  const intent = input.intent;
  const gatedHits = intent
    ? input.actionHits.filter((h) => actionSatisfiesIntentNeeds(intent, input.utterance, h.action))
    : input.actionHits;
  if (gatedHits.length < input.actionHits.length) {
    notes.push(
      `Need-bound filter removed ${input.actionHits.length - gatedHits.length} unrelated Action(s)`,
    );
  }

  // Prefer one Action unless utterance clearly needs a multi-capability pipeline
  const multi =
    /그리고|한\s*다음|후\s*에|그리고\s*나서|then|after\s+that|pipeline/i.test(input.utterance) &&
    (intent?.needs.length ?? 0) >= 2;
  const maxActions = input.maxActions ?? (multi ? 3 : 1);

  // Non-executable listing/knowledge as reference steps (never invoke)
  for (const hit of resourceHits.filter(
    (h) =>
      h.executable &&
      (h.resourceType === "product" || h.resourceType === "service" || h.resourceType === "knowledge"),
  ).slice(0, 3)) {
    steps.push({
      stepId: `ref_${hit.fileKey.slice(0, 24)}`,
      resourceId: hit.fileKey,
      resourceType: hit.resourceType,
      title: hit.title,
      consumeMode: hit.consumeMode,
      dependsOn: [],
      inputMapping: [],
      outputKeys: ["title", "description"],
      runtime: null,
      permission: { requiresConfirmation: false, destructive: false, risk: null },
      verification: ["published", "visibility"],
      recovery: { allowRetry: false, alternativeResourceIds: [] },
      parallelGroup: 0,
      reason: `discover score ${hit.score.toFixed(2)} · ${hit.consumeMode} only`,
    });
  }

  if (gatedHits.length === 0) {
    if (steps.length === 0) {
      notes.push("Hub Discovery 결과 없음 또는 Need-bound 불일치 — Composition empty");
    } else {
      notes.push("listing/knowledge reference steps only — no Action invoke");
    }
    return {
      planId: newId("cplan"),
      utterance: input.utterance,
      steps,
      notes,
      schemaWarnings,
      discoverySource: input.discoverySource ?? (resourceHits.length ? "files" : "action_registry"),
    };
  }

  const first = gatedHits[0]!;
  if (exclusiveDestructive(first.action)) {
    const alts = await findAlternativeResourceIds(first.action.id);
    steps.push({
      stepId: `act_${first.action.id}`,
      resourceId: first.action.id,
      resourceVersion: first.action.version,
      resourceType: "action",
      title: first.action.name,
      consumeMode: "invoke",
      dependsOn: [],
      inputMapping: [],
      outputKeys: outputKeys(first.action),
      inputContract: first.action.inputSchema.required ?? inputKeys(first.action),
      outputContract: outputKeys(first.action),
      runtime: first.action.runtimeRequirements.adapter,
      permission: {
        requiresConfirmation: true,
        destructive: true,
        risk: first.action.permissions.find((p) => p.destructive)?.risk ?? "critical",
      },
      verification: first.action.evidence.required,
      recovery: { allowRetry: false, alternativeResourceIds: alts },
      bindingStatus: "bound",
      parallelGroup: 0,
      reason: `exclusive destructive · score ${first.score}`,
    });
    notes.push("파괴적 Action은 단독 Composition만 허용합니다.");
    return {
      planId: newId("cplan"),
      utterance: input.utterance,
      steps,
      notes,
      schemaWarnings,
      discoverySource: input.discoverySource ?? "action_registry",
    };
  }

  const topScore = first.score;
  const floor = Math.max(topScore * 0.55, topScore - 6);
  const strong = gatedHits.filter((h) => h.score >= floor && !exclusiveDestructive(h.action));
  const selected: DiscoveryHit[] = [];
  const seenIntent = new Set<string>();
  for (const hit of strong) {
    if (selected.length >= maxActions) break;
    const key = hit.action.intent || hit.action.id;
    if (seenIntent.has(key) && selected.length > 0) continue;
    seenIntent.add(key);
    selected.push(hit);
  }
  if (selected.length === 0) {
    selected.push(gatedHits.find((h) => !exclusiveDestructive(h.action)) ?? first);
  }
  notes.push(`Need-bound Composition selected ${selected.length} Action(s) (max=${maxActions})`);

  // Data resource hits that can feed actions
  const dataRefs = resourceHits
    .filter((h) => h.executable && h.resourceType === "data")
    .slice(0, 2);
  const dataStepIds: string[] = [];
  for (const data of dataRefs) {
    const stepId = `data_${data.fileKey.slice(0, 20)}`;
    dataStepIds.push(stepId);
    steps.push({
      stepId,
      resourceId: data.fileKey,
      resourceType: "data",
      title: data.title,
      consumeMode: "query",
      dependsOn: [],
      inputMapping: [],
      outputKeys: ["facts", "entityId"],
      runtime: null,
      permission: { requiresConfirmation: false, destructive: false, risk: null },
      verification: ["verification_status"],
      recovery: {
        allowRetry: true,
        alternativeResourceIds: await findAlternativeResourceIds(data.fileKey),
      },
      parallelGroup: 0,
      reason: `data query · score ${data.score.toFixed(2)}`,
    });
  }

  const fetchers = selected.filter((h) => isFetcher(h.action));
  const writers = selected.filter((h) => !fetchers.includes(h));
  const wave0 = fetchers.length > 0 ? fetchers : selected.slice(0, 1);
  const wave1 = writers.filter((h) => !wave0.includes(h));

  const wave0StepIds: string[] = [];

  for (const hit of wave0) {
    const stepId = `act_${hit.action.id}`;
    wave0StepIds.push(stepId);
    const dependsOn = [...dataStepIds];
    const inputMapping: IoMapping[] = dataStepIds.map((id) => ({
      fromStepId: id,
      fromKey: "*",
      toKey: "*",
    }));
    const risk =
      hit.action.permissions.find((p) => p.risk)?.risk ??
      (hit.action.permissions.some((p) => p.destructive) ? "critical" : null);
    steps.push({
      stepId,
      resourceId: hit.action.id,
      resourceVersion: hit.action.version,
      resourceType: "action",
      title: hit.action.name,
      consumeMode: "invoke",
      dependsOn,
      inputMapping,
      outputKeys: outputKeys(hit.action),
      inputContract: hit.action.inputSchema.required ?? inputKeys(hit.action),
      outputContract: outputKeys(hit.action),
      runtime: hit.action.runtimeRequirements.adapter,
      permission: {
        requiresConfirmation: hit.action.permissions.some((p) => p.requiresConfirmation),
        destructive: hit.action.permissions.some((p) => p.destructive),
        risk,
      },
      verification: hit.action.evidence.required,
      recovery: {
        allowRetry: true,
        alternativeResourceIds: await findAlternativeResourceIds(hit.action.id),
      },
      bindingStatus: "bound",
      parallelGroup: dataStepIds.length > 0 ? 1 : 0,
      reason: `discover score ${hit.score} (${hit.reasons.slice(0, 3).join(", ") || "match"})`,
    });
  }

  for (const hit of wave1) {
    const stepId = `act_${hit.action.id}`;
    const dependsOn: string[] = [];
    const inputMapping: IoMapping[] = [];
    for (const prior of wave0) {
      const priorStepId = `act_${prior.action.id}`;
      const match = schemasCompatible(prior.action, hit.action);
      if (match.ok) {
        dependsOn.push(priorStepId);
        for (const key of match.overlap) {
          inputMapping.push({ fromStepId: priorStepId, fromKey: key, toKey: key });
        }
        if (match.overlap.length === 0) {
          inputMapping.push({ fromStepId: priorStepId, fromKey: "*", toKey: "*" });
        }
      } else {
        schemaWarnings.push(`${prior.action.id}→${hit.action.id}: ${match.detail}`);
      }
    }
    // Required inputs with no producer → soft schema warning (hard fail only if mapping refs break)
    const required = hit.action.inputSchema.required ?? inputKeys(hit.action);
    for (const key of required) {
      if (!inputMapping.some((m) => m.toKey === key || m.toKey === "*")) {
        schemaWarnings.push(`input_unbound:${hit.action.id}.${key}`);
      }
    }
    const risk =
      hit.action.permissions.find((p) => p.risk)?.risk ??
      (hit.action.permissions.some((p) => p.destructive) ? "critical" : null);
    steps.push({
      stepId,
      resourceId: hit.action.id,
      resourceVersion: hit.action.version,
      resourceType: "action",
      title: hit.action.name,
      consumeMode: "invoke",
      dependsOn,
      inputMapping,
      outputKeys: outputKeys(hit.action),
      inputContract: hit.action.inputSchema.required ?? inputKeys(hit.action),
      outputContract: outputKeys(hit.action),
      runtime: hit.action.runtimeRequirements.adapter,
      permission: {
        requiresConfirmation: hit.action.permissions.some((p) => p.requiresConfirmation),
        destructive: hit.action.permissions.some((p) => p.destructive),
        risk,
      },
      verification: hit.action.evidence.required,
      recovery: {
        allowRetry: true,
        alternativeResourceIds: await findAlternativeResourceIds(hit.action.id),
      },
      bindingStatus: "bound",
      parallelGroup: dependsOn.length ? (dataStepIds.length > 0 ? 2 : 1) : wave0StepIds.length ? 1 : 0,
      reason: `compose after ${dependsOn.join(",") || "independent"} · score ${hit.score}`,
    });
  }

  if (!steps.some((s) => s.resourceType === "action")) {
    const hit = selected[0]!;
    steps.push({
      stepId: `act_${hit.action.id}`,
      resourceId: hit.action.id,
      resourceVersion: hit.action.version,
      resourceType: "action",
      title: hit.action.name,
      consumeMode: "invoke",
      dependsOn: dataStepIds,
      inputMapping: [],
      outputKeys: outputKeys(hit.action),
      inputContract: hit.action.inputSchema.required ?? inputKeys(hit.action),
      outputContract: outputKeys(hit.action),
      runtime: hit.action.runtimeRequirements.adapter,
      permission: {
        requiresConfirmation: hit.action.permissions.some((p) => p.requiresConfirmation),
        destructive: hit.action.permissions.some((p) => p.destructive),
        risk: null,
      },
      verification: hit.action.evidence.required,
      recovery: { allowRetry: true, alternativeResourceIds: [] },
      bindingStatus: "bound",
      parallelGroup: 0,
      reason: `single Action · score ${hit.score}`,
    });
  }

  notes.push(
    `plan ${steps.filter((s) => s.resourceType === "action").length} Action(s) · ${steps.length} step(s) · groups ${[
      ...new Set(steps.map((s) => s.parallelGroup)),
    ].join(",")}`,
  );

  return {
    planId: newId("cplan"),
    utterance: input.utterance,
    steps,
    notes,
    schemaWarnings,
    discoverySource: input.discoverySource ?? (resourceHits.length ? "mixed" : "action_registry"),
  };
}
