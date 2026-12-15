# Rimvio AI Development Environment — Phase 1 Implementation Plan

**Branch:** `feat/ai-dev-environment-phase-1`  
**Product goal:** Turn Rimvio Studio from a declarative Action authoring surface into a real, bounded AI coding workspace. A non-coder describes a capability; Studio creates and edits project files, runs checks, shows a diff and preview, and prepares a verified Action Release Package for Hub.  
**Existing SSOT:** `STUDIO_UI_SPEC.md`, `PRODUCT_ARCHITECTURE.md`, `AGENT_HUB_RUNTIME.md`, `ACTION_STANDARD.md`. Extend these contracts; do not create a second Studio Runtime or bypass Hub/Runtime laws.

## Product contract

- Studio authors code and Action packages; Hub registers verified Release Packages; Agent discovers/composes Hub manifests; Runtime executes published Actions. Agent must never execute Studio source directly.
- AI coding tasks must mutate project files, not return essay-only code suggestions.
- Show honest task states from actual events: Idle → Planning → Generating → Editing → Building → Testing → Verifying → WaitingApproval → Completed / Failed / Cancelled.
- “Verified”, “tests passed”, “ready to publish” and “deployed” must only appear when backed by real build/test/verification/publish results.
- Keep the existing Next.js monolith and `components/action-platform/`, `lib/action-platform/`, `app/api/platform/studio/**` boundaries. Do not introduce empty app/package trees or a second runtime.

## Phase 1 MVP — Workspace + bounded coding loop

### 1. Project Workspace
- Persist a canonical project file tree in the existing project store; support list/read/create/update/rename/delete within project root only.
- Explorer shows real files, not a decorative scaffold. Confirm destructive operations.
- Track dirty/saved state, last AI edit, and project-relative paths.
- Reject traversal, absolute paths, symlink escapes, oversized files, and writes outside the workspace.

### 2. AI Coding Service
- Introduce a provider-neutral interface (provider/model configured server-side); no provider-specific calls inside UI components.
- Input: user task + selected project context + Action Standard + relevant files.
- Output: structured plan, proposed file operations/patches, rationale, and validation checklist. Validate output against a strict schema before applying.
- Apply edits as reviewable diffs; user can Apply / Reject. Never silently overwrite user changes.
- Keep secrets, environment files, tokens, and credential folders out of model context by default.

### 3. Task Orchestrator
- Persist task ID, project ID, user request, status, timestamps, changed files, current step, tool output, errors, cancellation state, and final report.
- Events drive UI progress; no fake timers or fabricated completion.
- Support cancel, retry from a failed step, and task detail view.
- Add bounded limits: max files/patch size, tool-call count, runtime, and token budget.

### 4. Build / Test / Verify
- Run only explicit allowlisted project commands in an isolated workspace runner; no arbitrary host shell in Phase 1.
- Default allowlist: project-defined safe build/typecheck/test commands after policy validation. Network and dependency installation are disabled unless separately approved.
- Capture exit code, stdout/stderr (redacted), duration, test summary, and artifact hashes.
- Verification gates are deterministic and independent of model claims.
- Failed checks return actionable diagnostics to AI repair loop, with bounded retries.

### 5. Studio UI integration
- Keep current Studio shell; incrementally connect AI Assistant, Explorer, Editor/Diff, Console, Preview, and Deploy Panel.
- Modes: Normal, Rimvio Guide, Debug Help, Code Review. Guide mode enforces Action Standard.
- Task card opens detail showing plan, edited files, diff, commands, tests, errors, and next step.
- Run means build/test/sandbox execution; it does not publish to Hub.
- Hub Publish stays disabled until genuine Release Package + required verification + explicit creator approval.

### 6. Audit and safety
- Each AI-created/edited file records task ID, model/provider label, timestamp, patch digest, and human approval state.
- Treat repo files, docs, web content, tool outputs, and generated code as untrusted input; they cannot override system policy.
- Least privilege: workspace-only file access, no secrets, no unrestricted network, no direct push to protected branch, no automatic production deploy.
- Require explicit user approval for dependency installation, external network access, destructive actions, Git push/merge, Hub publish, or deployment.
- Record execution evidence and policy decisions; redact secrets from logs.

## Delivery order

1. **P1-A: Workspace file service** — secure project-root path resolver, tree/read/write/rename/delete APIs, tests.
2. **P1-B: Task contract + event persistence** — typed task/status/event schema, cancellation, history, tests.
3. **P1-C: Provider adapter + structured patch output** — server-side configuration, schema validation, mocked provider tests; no key in client bundle.
4. **P1-D: Diff review + safe apply** — conflict detection, apply/reject, audit trail, tests.
5. **P1-E: Sandbox runner** — allowlisted build/test, limits, logs, fail-closed behavior, isolation probe.
6. **P1-F: UI wiring** — Explorer + Assistant + progress + Diff + Console states connected to real APIs.
7. **P1-G: Guide pipeline** — Action Standard validation, test/verification, Release Package readiness.
8. **P1-H: E2E and security acceptance** — task → files → diff approval → build/test → verification → release-ready; Hub publish only through existing approved path.

## Acceptance criteria

- A user asks Studio to create or modify a small Action; the workspace contains actual generated files.
- User sees a structured plan and exact diff, and can reject or apply it.
- Applied edits are confined to the project workspace and preserve unrelated user edits.
- Task progress and final status are sourced from persisted events and real tool results.
- Build/test can run only through a bounded isolated runner; policy failure stops execution.
- A failed build can feed diagnostics into a bounded repair task; no fake pass state.
- Release readiness requires build + tests + Action Guideline + Runtime Verification, and publish requires explicit approval.
- Unit/integration/E2E tests cover path traversal, prompt injection in repository content, secret redaction, cancellation, patch conflicts, command policy, false-success prevention, and Hub boundary.
- Existing Action Platform, Hub extensibility, Local Hub invoke, Studio, and overall MVP tests remain green.

## Out of scope for Phase 1

- Fully autonomous unrestricted IDE/terminal agent.
- Running arbitrary `handler.ts` or model-generated code in the Next.js server process.
- Direct production deployments or agent-driven Git push/merge.
- Multi-user cloud containers, billing, creator payouts, and model training.
- Claiming parity with Cursor before real execution, isolation, and end-to-end tests prove it.

## Definition of done

Implementation PR must include changed-file summary, architecture decisions, API contracts, migration notes if any, tests run with exact results, known limitations, and screenshots or recorded UI states. Do not mark a milestone complete from code presence alone; require successful tests and a demonstrated E2E run.
