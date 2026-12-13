# Rimvio Digital Ontology (locked direction)

**Roles (not either/or):**

| Layer | Role |
|---|---|
| **Studio** | Create & edit ontology (entities · relations · properties) |
| **Hub** | Ontology Registry — version · verification · dependencies |
| **Agent** | Traverse ontology → discover Data / Formula / Simulation → verify → respond |
| **Agent result UI** | Highlight subgraph (why this answer) |

```text
STUDIO: Data · Schema · Ontology · Formula · Simulation · Action · Composer
HUB:    Data · Ontology · Formula · Simulation · Action registries
AGENT:  ontology traverse → resource discovery → plan → execute → graph projection
```

**Wire:** `lib/ontology-pool/` · `lib/ontology-pool/agent/` (resolver · planner · traverse · discovery · executor · evidence) · Product Agent `tryOntologyAwarePlan`

**Agent loop:** Intent → Ontology resolve → Traverse → Data/Formula/Action discover → Verify → Evidence + graph highlight (no invented causes without data)

**PR reject:** Agent invents entities not in ontology · Studio treats ontology as chat SSOT · Merging Canonical facts into ontology nodes without Data Pool