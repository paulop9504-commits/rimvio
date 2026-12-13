# Rimvio Studio — UI / UX Functional Spec (locked)

**Reference screen:** product Studio IDE mock (`product-price-research`).  
**Product role:** AI developer + professional IDE + Action release platform.  
**Code today:** `components/action-platform/studio-ide.tsx` · `lib/action-platform/studio.ts` · `/platform/studio` · `/api/platform/studio/**`  
**Related:** [`PRODUCT_ARCHITECTURE.md`](./PRODUCT_ARCHITECTURE.md) · [`ACTION_STANDARD.md`](./ACTION_STANDARD.md) · [`API.md`](./API.md)

> Every button either performs a real action, opens a defined state/dialog, or is labeled **not shipped**.  
> Never show verified / tests passed / deployed unless Runtime + Verification confirm it.

---

## 1. Three jobs (do not collapse)

| Job | User | Surface |
|---|---|---|
| **AI developer** | NL → Action under Guideline | AI Assistant (Guide mode default for Action create) |
| **Dev IDE** | Edit · run · debug · preview | Explorer · Editor · Console · Preview |
| **Action release** | Verify → package → Hub | Deploy Panel · Creator Center |

Non-coders can ship via AI; pros edit files and debug the same project.

---

## 2. Layout (7 regions from reference)

```text
┌─ GlobalNav: Logo · Hub · Studio · Explore · Search ⌘K · Alerts · Account ─┐
│ Icon rail: AI · Files · Debug · Deploy · Analytics · Settings              │
│ ┌ Explorer ┐ ┌ AI Assistant ┐ ┌ Editor + tabs + Run ┐ ┌ Preview/Docs/Analytics ┐ │
│ │ tree     │ │ modes · chat │ │ breadcrumbs         │ │ live Action UI          │ │
│ │ Creator  │ │ task card    │ │ source              │ ├ Deploy (ready/status) ─┤ │
│ │ card     │ │ result card  │ ├ Console: Terminal · Problems · Output · Debug ─┤ │
└──────────────────────────────────────────────────────────────────────────────┘
```

| Region | Owns | Never |
|---|---|---|
| **A GlobalNav** | Surface switch · ecosystem search · account | Fake Hub inventory |
| **B Explorer** | Project tree · file CRUD | Host FS outside project sandbox |
| **C AI Assistant** | Modes · tasks · progress · result cards | Claim success without tests |
| **D Editor** | Tabs · edit · save · Run | Decorative Run |
| **E Preview** | Output UI · Docs · Analytics | Static marketing mock as “live” without label |
| **F Console** | Build/Test/Run/Verify logs · Problems · Debug | Secrets in logs |
| **G Deploy** | Version · notes · gate statuses · Hub publish | Publish unverified packages |

**Studio shell (current):** 7-region IDE in `studio-ide.tsx` — GlobalNav · icon rail · Explorer tree · AI Assistant · Editor+Run · Preview/Docs/Analytics · Console · Deploy. Nested `src/actions/...` scaffold is written alongside root `action.json` (Runtime SSOT).

---

## 3. Global navigation

| Control | On click | Data |
|---|---|---|
| Logo | Agent / platform home | Recent projects · Actions |
| Hub | `/platform/hub` | Verified catalog |
| Studio | `/platform/studio` | Project list |
| Explore | Hub ecosystem browse | Actions · Creators · templates (**not shipped**) |
| Search ⌘K | Overlay: Actions · project files · docs · Creators | Ranked hits → detail or file |
| Alerts | Notification drawer | Failures · test · review · deploy (**not shipped**) |
| Profile | Account · Creator · settings | Session user |

Search is **ecosystem-wide**, not file-only. Clicking a hit opens Action detail or the file in Editor.

---

## 4. Explorer

### Canonical project shape (target)

```text
product-price-research/
├── src/actions/product-price-research/
│   ├── index.ts      # createAction / entry
│   ├── schema.ts
│   ├── verify.ts
│   └── runtime.ts
├── src/components/   # Preview UI (PriceResultCard, SearchForm, …)
├── src/lib/
├── src/types/
├── tests/
├── docs/
├── README.md
├── guide.md
├── package.json
├── tsconfig.json
└── rimvio.config.ts
```

**MVP today:** flat files under project store (`action.json`, `README.md`, …) — migrate toward this tree when SDK codegen lands; do not fake a tree that is not on disk.

| Element | Behavior |
|---|---|
| Project name | Open settings · version |
| Folder chevron | Expand / collapse |
| File click | Open in Editor (path · language · dirty · diagnostics · last AI edit · diff vs last save) |
| Context menu | New file/folder · rename · delete (**confirm** on delete/overwrite) |
| Drag | Move within project sandbox |
| Search | Project file search |
| Git / changes | Modified files + Diff (**Git not connected** today — show honest empty state) |

---

## 5. AI Assistant

### Modes (policy differs — not tone only)

| Mode | Rules |
|---|---|
| **Normal** | UI/helpers · explain · edit; Guideline optional |
| **Rimvio Guide** (default for Action create) | Force Action Standard: Intent → Schema → Steps → Runtime → Verification → Recovery → Guideline → Test → Release prep |
| **Debug Help** | Logs · failing checks · repair · retest |
| **Code Review** | Security · quality · Standard compliance |

### Guide mode pipeline (must match Runtime truth)

```text
Intent → Design (I/O · Steps) → Code → Guideline check → Test → Verify
  → GeneratedActionCard → optional Release / Deploy CTA
```

### Input

Text · Enter send · Shift+Enter newline · attach file/image (context) · voice (**later**).  
AI must **mutate project files**, not essay-only replies.

### Task progress card

Driven by task events (not fake timers):

`Idle → Planning → Generating → Editing → Building → Testing → Verifying → WaitingApproval → Completed | Failed | Cancelled`

Click card → detail: current work · created/edited files · Diff · commands · tests · errors · next step.

### Generated Action card

```ts
interface GeneratedActionCard {
  actionId: string;
  name: string;
  description: string;
  category: string[];
  version: string;
  status: "draft" | "testing" | "verified" | "failed";
  testPassRate?: number; // only if tests ran
  verificationStatus: string;
  files: string[];
}
```

| Button | Action |
|---|---|
| 코드 확인 | Open primary Action file |
| 고도화 | New task on same Action |
| 다른 쇼핑몰 지원 | New adapter/step task |
| Hub 배포 | Start Deploy flow |

**Ban:** “검증 완료 / 100%” without Verification + tests.

---

## 6. Editor

| Control | Behavior |
|---|---|
| Tabs · close · + | Open / close / search-or-create |
| Run | Save → build/typecheck → package → **sandbox execute** → verify → update Preview · Console · Deploy gates |
| Breadcrumb | Path navigation |
| Edit | Highlight · format · diagnostics · find · undo/redo · autosave |
| Selection + AI | Propose Diff → user Apply / Reject |

Run is **dev execution**, not Hub publish.

---

## 7. Preview

Tabs: **Preview** · **Documentation** · **Analytics**.

```ts
interface ActionPreview {
  executionId: string;
  actionId: string;
  status: "idle" | "running" | "success" | "failed";
  input: unknown;
  output: unknown;
  uiComponent?: string;
  verification?: { passed: boolean; checks: Array<{ rule: string; passed: boolean; detail: string }> };
}
```

Render from **Output Schema** + last execution. Controls: rerun · edit input · responsive · open source URL when present.  
Fixture/sample runs must stay labeled.

---

## 8. Runtime Console

| Tab | Content |
|---|---|
| Terminal | Sandbox-allowed: build · test · verify · package |
| Problems | `{ file, line, column, severity, message }` → jump to Editor |
| Output | Build · test · run · package · deploy logs |
| Debug | Step · I/O · duration · retries · verification · recovery — **no secrets** |

---

## 9. Deploy Panel

Gates before Deploy enabled:

| Field | Meaning |
|---|---|
| Version | Semver |
| Release notes | Human changelog |
| Build / Test / Verification / Security | Pass/fail from real runs |
| Ready to deploy | All required gates green |

```text
Deploy → confirm → check gates → Manifest + Release Package
  → Creator approval → Hub register → result (URL · id · version · visibility)
```

```ts
interface ActionRelease {
  actionId: string;
  version: string;
  creatorId: string;
  manifest: ActionManifest;
  packageId: string;
  verificationReportId: string;
  releaseNotes: string;
  visibility: "private" | "unlisted" | "public";
  publishedAt?: string;
}
```

**MVP today:** checkbox approval + `publish` API when release package `readyToPublish` — no separate security grade UI.

---

## 10. Creator card

Not a dead ad. **시작하기** → Creator Dashboard:

Actions created · Hub published · runs · success rate · feedback · revenue · pending payout · improve suggestions.

**MVP:** link copy + usage attribution only · payout UI blocked until fee/refund/fraud policy.

---

## 11. End-to-end flow

```text
Studio → open/create project → AI (Guide) NL
  → context → design → code/files → build?
       ├ fail → debug → rebuild
       └ ok → sandbox run → Preview → verify?
            ├ fail → recover/edit → rerun
            └ ok → Release Package → approve → Hub → Agents discover
```

---

## 12. Status machines (button enablement)

### Assistant task

`Idle | Planning | Generating | Editing | Building | Testing | Verifying | WaitingApproval | Completed | Failed | Cancelled`

### Action lifecycle

```ts
type ActionStatus =
  | "draft" | "designing" | "coding" | "building" | "testing"
  | "verifying" | "verified" | "release_ready" | "published" | "failed";
```

| Status | Deploy | Publish |
|---|---|---|
| coding / testing | off | off |
| verified | Release package ok | off until release_ready + approval |
| published | Update flow | Hub link + stats |

---

## 13. Target component map (incremental)

Keep under `components/action-platform/` until extract; do not invent empty `apps/studio` package.

| Spec component | Current | Next |
|---|---|---|
| StudioLayout / GlobalNavigation | `PlatformNav` + shell | Explore · ⌘K · alerts |
| ExplorerPanel | Flat file list | Tree · CRUD · confirm delete |
| AIAssistantPanel + modes | Bottom prompt only | Left chat · 4 modes · task card |
| TaskProgressCard / GeneratedActionCard | Phase list in inspect | Cards + Diff detail |
| CodeEditorPanel / tabs | Single textarea | Tabs · Run · breadcrumbs |
| Preview / Docs / Analytics | — | Output-driven Preview first |
| RuntimeConsole / Problems | Single log `<pre>` | 4 tabs |
| DeployPanel | Inspect bottom | Gate badges · notes · rocket CTA |
| CreatorCard | — | Dashboard entry |

Hooks / services stay in `lib/action-platform/` + `/api/platform/studio/**` (extend, don’t fork a second Studio Runtime).

---

## 14. API contracts (target ↔ now)

| Target | Current route | Notes |
|---|---|---|
| GET project / tree / files | `GET .../projects/:id` | Flat files |
| PATCH/POST/DELETE files | `PUT .../files` | Create/update only |
| POST agent tasks · GET · cancel | `POST .../agent` | Sync declarative agent · no SSE yet |
| POST build / test / run / verify | `POST .../test` | Combined guideline + execute |
| POST release · Hub publish | `POST .../publish` | Needs `approvePublish` |

Prefer SSE/WebSocket for task progress when modes + long runs land.

---

## 15. Gap checklist (image + this spec vs shipped)

| Item | Status |
|---|---|
| 7-pane IDE chrome | Partial (3-pane) |
| Hub / Studio nav | Shipped |
| Explore · ⌘K · Alerts | Missing |
| Icon rail (AI/Files/Debug/Deploy/…) | Missing |
| Nested `src/actions/...` tree | Flat files |
| AI modes (4) | Missing (single agent path) |
| Task progress + GeneratedActionCard | Phases only |
| Attachments / voice | Missing |
| Monaco-class editor · tabs · Run pipeline | Textarea · Test button |
| Live Preview / Docs / Analytics | Missing |
| Console 4 tabs | Single log |
| Deploy gates UI · release notes field | Thin publish |
| Creator Dashboard | Attribution only |
| `createAction` / `@rimvio/sdk` surface | Declarative `action.json` steps |
| Manifest **Target** field | Not in schema yet |
| Isolated command Terminal | Not shipped (fixture Runtime only) |
| Toxicity / quality grade | Not shipped — do not fake |
| Git integration | Explicitly disconnected |

---

## 16. Implementation law for Cursor

1. Inspect repo · preserve working `/platform/*` slice.  
2. Grow Studio UI toward this layout **incrementally** — no full static mock replace.  
3. Wire every control to real state or mark **not shipped**.  
4. AI: read project → plan → write files → test → verify → truthful status.  
5. Sandbox only · no unrestricted host FS/network · secrets out of logs.  
6. Destructive ops need confirm; Hub publish needs explicit approval.  
7. Document mocks/fixtures in UI and evidence.

### Done when

- Primary controls do real work or honest empty/disabled states  
- AI reads/writes project files visible in Explorer  
- Run/Test updates Console + (when built) Preview from real execution  
- Failures show logs/Problems  
- Verification ties to Runtime checks  
- Release Package → approved Hub publish reflects in Hub UI  
