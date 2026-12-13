# Hub Extensibility E2E

**Hypothesis:** Agent is not a fixed feature list. A verified Hub **Release Package** (Manifest + allowlisted Runtime interpreter) can be discovered, composed, executed, verified, and evidenced **without** hardcoding the Action id in Agent Core.

## What the test proves

Command: `npm run test:hub-extensibility` (also chained from `npm run test:action-platform`)

1. `publishReleasePackage` for `utility.text-analysis` (action.json + handler.json `text_stats_v1`)  
2. Runtime handler **auto-installed** from the package (no manual `registerActionHandler` in the test)  
3. NL → Discovery → Composition → Permission → Runtime → Verification → Evidence  
4. Disable → handler unregistered + Runtime dispatch **0**  
5. Republish → handler reinstalled from package store → works again  
6. `agent.ts` / `discovery.ts` / `composer.ts` contain **no** `utility.text-analysis` string; hashes stable across the test

## What it does **not** claim

- Arbitrary `handler.ts` eval or unrestricted OS code from Studio  
- Interpreters outside the Hub allowlist (`text_stats_v1` today)  
- Live NLP / external APIs (this Action is **fixture** local string stats)

## Adding another Action (honest recipe)

1. Write Manifest (Action Standard) + `handler.json` `{ "specVersion": "1", "interpreter": "<allowlisted>" }` when using `invoke_registered`  
2. Ship or extend an allowlisted interpreter in `release-interpreters.ts` (Runtime / Hub — not Agent Core)  
3. Build a verified Release Package → `publishReleasePackage` (or Studio `publishProject`)  
4. Set `tags` (+ optional `discoverySynonyms`) so Discovery can rank without Agent Core edits  
5. Do **not** edit Agent Core for that Action id

Studio path: `publishProject` → `publishReleasePackage` → post-install verification → disable on verify failure.

Desktop / Local Hub path: `publishLocalHubReleasePackage` → same interpreter install → Discovery when `shouldIncludeLocalHub()` (see `HYBRID_PLATFORM.md`). SaaS Agent does not merge Local Hub.
