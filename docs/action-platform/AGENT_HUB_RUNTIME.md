# Studio · Hub · Agent · Runtime (locked)

**One sentence:** Studio *authors* Actions; Hub *registers* them; Rimvio Agent *discovers & composes* Hub Actions; Runtime *executes* them. Agent never reads Studio project source to run work.

```text
Hub Studio  →  publish verified Release Package
     ↓
Rimvio Hub  →  Action Registry (Manifest · Schema · Permission · Verification · Recovery · Version)
     ↓
Rimvio Agent → Intent → Plan → Discover → Select → Compose → Permission
     ↓
Action Runtime → Execute → Verify → Evidence → (next Action | Recovery) → Result
```

## Role law

| Layer | Owns | Never |
|---|---|---|
| **Studio** | Author · test · guideline · release package | Being the Agent’s execution source |
| **Hub** | Searchable Registry of verified manifests | Running Actions without Runtime |
| **Agent** | Intent · discovery · composition · scheduling | Executing Action code inline / dumping code into prompts |
| **Runtime** | Permission · execute · verify · evidence · recovery | Trusting model claims of success |

## Agent loop (product)

```text
User Request
  → Intent Parser
  → Task Planner
  → Hub Action Discovery (Registry only)
  → Action Selector
  → Capability Composer (+ Schema Matcher)
  → Permission Manager
  → Runtime Dispatcher
  → Verification · Evidence · Recovery
  → Final Response
```

## Discovery inputs

Search ranking uses Manifest fields, not repo paths:

`id · intent · description · category · tags · inputSchema · outputSchema · permissions · runtimeRequirements · verification · version · usage/trust`

Ranking (MVP):

1. **tags** overlap with intent needs / utterance tokens (required signal to enter the hit list)  
2. Capability boosts derived from tags (price · sector · live quotes · shutdown · text stats)  
3. Local **bag-hash embedding** cosine (`discovery-embed.ts`, `baghash_v1`) — **re-rank only**, never invents hits alone  
4. Optional `metadata.discoverySynonyms`

Not claimed: OpenAI/Voyage embeddings, Postgres pgvector, or Action-id hardcoding in Agent Core.

## Composition

Actions chain by **Output Schema → Input Schema** compatibility. Parallel when no dependency. Agent chooses Actions by capability, not by opening Studio `src/actions/**`.

## Code map (this repo)

| Concern | Module |
|---|---|
| Hub Registry | `lib/action-platform/registry.ts` |
| Discovery | `lib/action-platform/discovery.ts` |
| Compose + schema match | `lib/action-platform/composer.ts` |
| Product Agent | `lib/action-platform/agent.ts` |
| Runtime | `lib/action-platform/runtime.ts` |
| Studio authoring | `lib/action-platform/studio.ts` · `coding-agent/` |

## E2E MVP

Canonical walkthrough: [`E2E_ACTION_EXECUTION_MVP.md`](./E2E_ACTION_EXECUTION_MVP.md)  
MVP Action id: `commerce.price-compare` (**fixture**, not live shopping).

## PR reject

- Agent loading Studio workspace files to “run” an Action
- Treating chat essay as execution truth
- Publish without Verification
- Skipping Hub discovery and hardcoding private executors per domain (except labeled builtins in Registry)
- Labeling fixture runs as live success
