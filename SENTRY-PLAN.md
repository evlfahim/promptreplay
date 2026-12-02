# PromptReplay

> PromptReplay is a local-first prompt replay tool that records every prompt version and run in a local SQLite store, then shows token/cost/output deltas between versions and one-click replays against test cases — so you see what changed and why, not just a log of what happened.

Task: PromptReplay: local-first prompt replay that shows token, cost and output deltas and one-click replay; better than prompt logs by showing what changed and why #productivity #vscode #web _(idea from Jarvis)_

## Why it is better than what exists
- OpenLLM-Monitor (passive dashboard, no version diffing or regression gate)
- ai-flight-recorder (timeline of events, but no prompt-version comparison or replay-against-baseline)
- prompt-gate (gate only, no UI or one-click replay)
- promptdiff (closest, but no VS Code integration and no cost-by-version breakdown)

## Features
- Local SQLite store of prompt versions, runs, and test cases (no cloud)
- One-click replay of a prompt version against a suite of test cases with replay cache
- Token, cost and output deltas between two prompt versions (diff view)
- Noise-aware repeatability stats (mean/variance across samples)
- Regression gate: exit 1 when candidate is worse, a must-pass case fails, or cost rises
- Web dashboard (local) with timeline, cost-by-version and delta views
- VS Code extension wrapper (core logic separate from UI)
- Export/import of runs as portable JSON files

## Stack
TypeScript/Node (core library) + SQLite (better-sqlite3) + local web UI (Vite/React or plain HTML), VS Code extension as thin wrapper

## Becoming a plugin
Core logic lives in a framework-free TypeScript package (prompt-replay-core) exposing a CLI and a programmatic API; the VS Code extension and web UI are thin wrappers around it, so it can be wrapped as a VS Code extension or any other plugin by importing the core.

## Steps
- [x] 1. Scaffold npm workspace: prompt-replay-core (TS), web UI, vscode extension; add vitest and a smoke test
- [x] 2. Implement SQLite schema (prompt_versions, runs, test_cases, results) and a store module with tests
- [x] 3. Implement prompt runner: load prompt version + suite, call OpenAI-compatible endpoint (Ollama default), record tokens/cost/latency, with replay cache keyed on prompt+input+settings
- [x] 4. Implement delta engine: compare two runs/versions (token delta, cost delta, output diff, pass/fail delta) with unit tests
- [x] 5. Implement regression gate: baseline vs candidate, noise-aware stats, exit code 1 on regression
- [x] 6. Build CLI: replay, diff, gate, list commands; verify each with a fake model adapter
- [x] 7. Build local web dashboard: version list, run timeline, delta view, one-click replay button
- [x] 8. Add export/import of runs as portable JSON
- [x] 9. Write VS Code extension: commands for replay/diff/gate, status bar showing gate result, reusing prompt-replay-core
- [x] 10. Write README: how to run locally, how to use the CLI/web UI, and how to turn it into a plugin (import core, wrap in extension/web)
- [x] 11. Make gate (CLI and web) error/exit 1 when the candidate version does not exist, matching the missing-baseline behavior
- [ ] 12. Return 4xx status codes from web /api/replay and /api/diff for missing/invalid version ids
- [ ] 13. Show expected-vs-actual output detail in diff/gate output and fix the demo/test data so pass rates are meaningful
- [ ] 14. Persist the replay cache (e.g., in SQLite) so identical replays across CLI invocations are reused
