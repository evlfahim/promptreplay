# PromptReplay

Local-first prompt replay: records every prompt version and run in a local SQLite store, then shows token/cost/output deltas between versions and one-click replays against test cases — so you see what changed and why, not just a log of what happened.

No cloud, no accounts: everything lives in a local SQLite database.

## Why PromptReplay

PromptReplay is built for teams who iterate on prompts and need to know whether a change actually helped — not just that it ran.

| Tool | What it does | What it misses |
| --- | --- | --- |
| OpenLLM-Monitor | Passive dashboard of LLM usage | No version diffing or regression gate |
| ai-flight-recorder | Timeline of events | No prompt-version comparison or replay-against-baseline |
| prompt-gate | Regression gate only | No UI or one-click replay |
| promptdiff | Prompt diffing | No VS Code integration and no cost-by-version breakdown |
| **PromptReplay** | Versioned runs + deltas + one-click replay + gate + local dashboard + VS Code wrapper | — |

## Features

- Local SQLite store of prompt versions, runs, and test cases (no cloud)
- One-click replay of a prompt version against a suite of test cases, with a persistent replay cache
- Token, cost and output deltas between two prompt versions (diff view)
- Noise-aware repeatability stats (mean/variance across samples)
- Regression gate: exits 1 when the candidate is worse, a must-pass case fails, or cost rises
- Local web dashboard: version list, run timeline, cost-by-version, delta view, one-click replay
- VS Code extension wrapper (thin UI over the core)
- Export/import of runs as portable JSON files

## Requirements

- Node.js >= 20
- npm >= 10

## Install & build

```bash
npm install
npm run build      # builds core (tsc), vscode (tsc), web (vite)
npm test           # runs the core test suite (vitest)
```

## Quick start (CLI)

The CLI is `prompt-replay` (from `packages/core`). It defaults to `./prompt-replay.db` (override with `--db <path>` or `PROMPT_REPLAY_DB`).

```bash
# add a prompt version
npx prompt-replay add-version --name "v1" --content "You are a helpful assistant."

# add a test case for it
npx prompt-replay add-test --version 1 --name "greeting" --input "hello" --expected "echo:hello"

# replay the version against its test cases (offline fake adapter by default)
npx prompt-replay replay --version 1

# list everything
npx prompt-replay list

# diff two versions (or two runs)
npx prompt-replay diff --baseline 1 --candidate 2
npx prompt-replay diff --baseline-run 1 --candidate-run 2

# regression gate (exits 1 on regression)
npx prompt-replay gate --baseline 1 --candidate 2

# export / import portable JSON
npx prompt-replay export --out runs.json
npx prompt-replay import --in runs.json
```

Replay against a real OpenAI-compatible endpoint (e.g. Ollama):

```bash
npx prompt-replay replay --version 1 --base-url http://localhost:11434/v1 --model llama3
```

Useful gate flags: `--max-cost-pct`, `--max-tokens`, `--max-latency-ms`, `--pass-tolerance`.

## Web dashboard

```bash
npm run build
cd packages/web && npm start        # serves on PORT (default 8787)
```

Open http://localhost:8787 — version list, run timeline, one-click replay, delta view and gate banner. Set `PROMPT_REPLAY_DB` to point at a specific database.

## VS Code extension

`packages/vscode` is a thin wrapper over `prompt-replay-core`. Commands:

- `PromptReplay: Replay version` — quick-pick a version, replay its test cases
- `PromptReplay: Diff versions` — baseline vs candidate delta report
- `PromptReplay: Run regression gate` — PASS/FAIL status bar item (click to re-run)

Set `promptReplay.dbPath` in VS Code settings to point at your database (defaults to `./prompt-replay.db` in the workspace).

## Turning it into a plugin

All logic lives in `prompt-replay-core`, which is framework-free and has no UI dependencies. To wrap it as a plugin:

```ts
import { Store, replayVersion, compareVersions, gate, FakeAdapter } from "prompt-replay-core";

const store = new Store("./prompt-replay.db");
const outcomes = await replayVersion(store, versionId, { adapter: new FakeAdapter() });
const d = compareVersions(store, baselineId, candidateId);
const r = gate(store, baselineId, candidateId);
store.close();
```

- **VS Code extension**: import core in `packages/vscode/src/extension.ts`, register commands, keep UI thin.
- **Web UI**: import core in `packages/web/server.mjs`, expose REST endpoints, render with React.
- **Any other plugin**: import the core package, use the `Store` API and `replayVersion`/`compareVersions`/`gate`, and bring your own UI.

The core exposes a CLI (`prompt-replay` bin) and a programmatic API (`prompt-replay-core`), so it can be wrapped as a VS Code extension, a web app, or any other plugin.

## Data model

SQLite tables: `prompt_versions`, `test_cases`, `runs`, `results`, `replay_cache`. Runs are cached by prompt+input+settings (`StoreBackedCache`, persisted in SQLite), so replays are cheap and deterministic across CLI invocations. Export/import produces a portable JSON file (`format: "prompt-replay"`, `format_version: 1`).

## Development

```bash
npm test           # vitest in packages/core
npm run typecheck  # tsc --noEmit across workspaces
```

## Repository layout

```
packages/core    prompt-replay-core — framework-free TypeScript library (SQLite store, runner, delta engine, regression gate, CLI)
packages/web     prompt-replay-web — local dashboard (Vite/React + zero-dependency Node API server)
packages/vscode  prompt-replay-vscode — VS Code extension (thin wrapper over core)
```
