# Action Standard

An action is valid only if `validateActionManifest` accepts it and `guidelineIssues` returns no issues. Publish and Studio release both call these checks.

Required fields:

`id`, `name`, `version`, `description`, `category`, `intent`, `tags`, `inputSchema`, `outputSchema`, `preconditions`, `steps`, `effects`, `permissions`, `runtimeRequirements`, `verification`, `recovery`, `evidence`, `dependencies`, `metadata`.

Rules enforced in code:

- `version` is `major.minor.patch`
- `tags` is a non-empty array of lowercase slugs (Hub Discovery primary signal)
- optional `metadata.discoverySynonyms` for NL synonyms (not a substitute for tags)
- `steps` are `emit_table` | `write_xlsx` | `windows_shutdown` | `stock_brief` | `invoke_registered`
- Fixture Actions: `file_exists` + `output_schema`; evidence includes `artifact_sha256`
- `windows-local` Actions: `runtime_accepted` + `output_schema`; evidence may use `runtime_result`; destructive + confirmation required
- Adapters: `fixture` | `api` | `browser` | `windows-local`
- `metadata.dataMode` is `fixture` or `live`
- A fixture action names a fixture reason or says the data is a sample
- `live` cannot use the fixture adapter
- The fixture adapter cannot set `network: true`
- Manifest text must not contain a secret-like token
- `api` / `browser` need network approval; `windows-local` needs `approvedDestructive` + `confirmation`

Execution order:

```text
Goal → Intent → Discovery → Composition → Permission
  → Runtime → Verification → Evidence → Outcome → Recovery
```

Success requires `verification.rules` to pass. For shutdown, success means **command accepted** (or Dry Run path verified) — not that the PC is already powered off.
