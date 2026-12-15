/**
 * Deterministic Hub Discovery embeddings (local bag-hash — not a hosted vector DB).
 * Ready to swap cosine input for a real embedding provider later without changing Agent Core.
 */

export const DISCOVERY_EMBED_DIM = 64;
export const DISCOVERY_EMBED_VERSION = "baghash_v1";

function hashToken(token: string): number {
  let h = 2166136261;
  for (let i = 0; i < token.length; i += 1) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Normalize NL / Manifest text into discovery tokens. */
export function tokenizeForDiscovery(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length >= 2);
}

/** Fixed-dim signed bag-of-tokens vector (deterministic, no network). */
export function embedBag(text: string, dim = DISCOVERY_EMBED_DIM): number[] {
  const vec = new Array<number>(dim).fill(0);
  const tokens = tokenizeForDiscovery(text);
  if (tokens.length === 0) return vec;
  for (const token of tokens) {
    const h = hashToken(token);
    const idx = h % dim;
    const sign = h & 1 ? 1 : -1;
    vec[idx]! += sign;
  }
  const norm = Math.sqrt(vec.reduce((sum, value) => sum + value * value, 0));
  if (norm === 0) return vec;
  return vec.map((value) => value / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export type DiscoveryDocument = {
  actionId: string;
  version: string;
  text: string;
  tags: string[];
  vector: number[];
  embedVersion: string;
};

export function buildDiscoveryDocument(input: {
  id: string;
  version: string;
  name: string;
  intent: string;
  description: string;
  category: string;
  tags: string[];
  effects: string[];
  preconditions: string[];
  synonyms?: string[];
}): DiscoveryDocument {
  const tags = normalizeTags(input.tags);
  const synonyms = (input.synonyms ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean);
  const text = [
    input.id,
    input.name,
    input.intent,
    input.description,
    input.category,
    ...tags,
    ...synonyms,
    ...input.effects,
    ...input.preconditions,
  ].join(" ");
  return {
    actionId: input.id,
    version: input.version,
    text,
    tags,
    vector: embedBag(text),
    embedVersion: DISCOVERY_EMBED_VERSION,
  };
}

const TAG_RE = /^[a-z][a-z0-9_-]{0,47}$/;

export function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const tag of tags) {
    if (typeof tag !== "string") continue;
    const trimmed = tag.trim().toLowerCase();
    if (!TAG_RE.test(trimmed)) continue;
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return out.slice(0, 24);
}

export function tagOverlapScore(queryTags: string[], actionTags: string[]): { score: number; matched: string[] } {
  const matched = actionTags.filter((tag) => queryTags.includes(tag) || queryTags.some((q) => tag.includes(q) || q.includes(tag)));
  return { score: matched.length * 5, matched };
}

/** Map intent needs → candidate tag vocabulary for soft matching. */
export function needsToQueryTags(needs: string[]): string[] {
  const map: Record<string, string[]> = {
    market_data: ["stock", "quotes", "market", "live"],
    research: ["research", "brief", "news", "sector"],
    financial: ["finance", "financial"],
    news: ["news", "brief"],
    commerce: ["commerce", "price", "shopping"],
    price: ["price", "commerce"],
    xlsx: ["xlsx", "excel", "report"],
    office: ["xlsx", "excel", "report"],
    csv_merge: ["csv", "merge", "xlsx", "excel", "file"],
    file: ["file", "csv", "xlsx"],
    software_acquire: ["software", "install", "winget", "download"],
    install: ["software", "install", "winget"],
    video_edit: ["video", "software", "install"],
    image_edit: ["image", "software", "install"],
    pdf_merge: ["pdf", "merge", "capability", "document"],
    capability_resolve: ["capability", "acquisition", "pdf", "action"],
    document: ["pdf", "document", "merge"],
    analysis: ["analysis", "stats", "text"],
    system_shutdown: ["shutdown", "system", "power"],
    shutdown: ["shutdown", "system", "power"],
    system: ["system", "shutdown"],
    general: [],
  };
  const tags: string[] = [];
  for (const need of needs) {
    for (const tag of map[need] ?? [need]) {
      if (tag && !tags.includes(tag)) tags.push(tag);
    }
  }
  return tags;
}
