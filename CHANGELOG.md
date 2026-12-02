# Changelog

## 0.1.0

Initial release.

- Local SQLite store of prompt versions, runs, and test cases (`prompt_versions`, `test_cases`, `runs`, `results`, `replay_cache`)
- Prompt runner with OpenAI-compatible endpoint support (Ollama default) and a deterministic offline fake adapter
- Persistent replay cache keyed on prompt+input+settings (SQLite-backed)
- Token, cost and output deltas between two prompt versions (diff view), including expected-vs-actual failure details
- Noise-aware repeatability stats (mean/variance across samples)
- Regression gate: exits 1 when the candidate is worse, a must-pass case fails, or cost rises; errors when baseline or candidate is missing
- CLI: `add-version`, `add-test`, `replay`, `diff`, `gate`, `list`, `export`, `import`
- Local web dashboard: version list, run timeline, cost-by-version, delta view, one-click replay, gate banner
- VS Code extension: replay/diff/gate commands with a status-bar gate result
- Export/import of runs as portable JSON files
