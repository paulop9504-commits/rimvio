# Rimvio Resource Pools (locked)

**One sentence:** One Hub platform hosts many **Resource Pool kinds**. Actions compose versioned resources by **reference** — they do not copy Pool contents into project folders.

**Parent:** Data facts live in [`../data-pool/ARCHITECTURE.md`](../data-pool/ARCHITECTURE.md). Data Pool is the first concrete Pool under this Hub surface.

```text
Rimvio Hub
├── Action Registry          (executable packages)
└── Resource Pools           (shared, versioned capabilities)
    ├── Data · Knowledge · Source · Tool · Skill · Verification   ← MVP
    ├── Formula · Workflow · Connector · Test · Evidence          ← Phase 2
    └── Runtime · Policy · Recovery · Performance                 ← Phase 3
```

## UI law (Studio)

```text
LEFT SIDEBAR
├── PROJECT          file tree (data · schemas · formulas · actions · …)
├── 라이브러리 (L1)  L3 Resource Pools — collapsible, searchable
├── QUALITY          Validation · Verification · Evidence
└── HUB              Published · Versions · Dependencies · Deployments

Center + right: [`../action-platform/RIMVIO_STUDIO_EXPERIENCE.md`](../action-platform/RIMVIO_STUDIO_EXPERIENCE.md)
```

- Pools sit **under** the file tree in the same left panel — not a separate product window.
- Selecting a resource opens **inspector** (overview · schema · lineage · usage · versions).
- Drag/connect stores **ID@version** in project `rimvio.resources.json` (never a private fork of Hub data).

## Common resource passport (every Pool item)

| Field | Required |
|---|---|
| `id` + `version` | yes |
| creator / provider | yes |
| description + purpose | yes |
| input / output schema (or N/A) | yes when callable |
| source + license | yes |
| verification status | yes |
| permissions | yes |
| compatibility tags | yes |
| usage count | yes (rollup) |
| update history | yes |

## Priority

| Phase | Pools |
|---|---|
| **MVP** | Data → Knowledge → Source → Tool · Skill · Verification |
| **Active early** | **Formula** (see [`FORMULA_POOL.md`](./FORMULA_POOL.md)) — promoted ahead of other Phase-2 pools |
| **2** | Workflow → Connector → Test → Evidence |
| **3** | Runtime → Policy → Recovery → Performance |

Do **not** ship fifteen independent products. Extend Hub catalog + Studio projection.  
Studio `ACTIVE_POOLS` = MVP + Formula.

## PR reject

- Copying Pool payloads into `src/` as the SSOT  
- Action-private duplicate of Hub Data/Knowledge  
- Pool UI that abandons the file-tree + pools sidebar pattern  
- Unversioned resource links  
- Treating unverified Pool items as Trusted without Verification Pool / status  
