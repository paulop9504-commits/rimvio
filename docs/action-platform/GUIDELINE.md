# Guideline

Studio and publish call `guidelineIssues` in `lib/action-platform/guideline.ts`.

An action passes when all of these are true:

1. The manifest passes `validateActionManifest`.
2. Verification includes `file_exists` and `output_schema`.
3. Fixture actions explain that the data is a sample.
4. `handler.ts`, when present, contains the action id.
5. The manifest does not ask the fixture adapter to open the network.
6. The test input produces a verified execution before a release package is written.

Release packages are written only after that execution is verified. Hub publish requires `approvePublish: true` and runs the test again.

File writes reject paths outside the project, dotfiles, and names that look like secrets. The runtime does not evaluate TypeScript in the project.
