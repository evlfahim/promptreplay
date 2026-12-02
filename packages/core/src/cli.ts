#!/usr/bin/env node
import { createHash } from "node:crypto";
import { Store } from "./store.js";
import { replayVersion, OpenAICompatibleAdapter, type ModelAdapter, type ModelCallResult, type ModelSettings } from "./runner.js";
import { compareVersions, compareRuns } from "./delta.js";
import { gate } from "./gate.js";
import { exportToFile, importFromFile } from "./export.js";

const VERSION = "0.1.0";

function usage(): never {
  console.error(`prompt-replay v${VERSION} — local-first prompt replay

Usage:
  prompt-replay list [--db <path>]
  prompt-replay add-version --name <name> --content <text> [--notes <text>] [--db <path>]
  prompt-replay add-test --version <id> --name <name> --input <text> [--expected <text>] [--db <path>]
  prompt-replay replay --version <id> [--db <path>] [--fake] [--model <m>] [--base-url <url>]
  prompt-replay diff --baseline <versionId> --candidate <versionId> [--db <path>]
  prompt-replay diff --baseline-run <id> --candidate-run <id> [--db <path>]
  prompt-replay gate --baseline <versionId> --candidate <versionId> [--db <path>] [--max-cost-pct <n>] [--max-tokens <n>] [--max-latency-ms <n>] [--pass-tolerance <n>]
  prompt-replay export --out <file> [--db <path>]
  prompt-replay import --in <file> [--db <path>]

Options:
  --db <path>   SQLite database path (default: ./prompt-replay.db or $PROMPT_REPLAY_DB)
  --fake        Use deterministic fake model adapter (default for replay when no --base-url)
  --help        Show this help
`);
  process.exit(2);
}

function parseArgs(argv: string[]): { cmd: string; opts: Record<string, string | boolean> } {
  const [cmd, ...rest] = argv;
  const opts: Record<string, string | boolean> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("--")) {
      const key = a.slice(2).replace(/-/g, "_");
      const next = rest[i + 1];
      if (next === undefined || next.startsWith("--")) opts[key] = true;
      else { opts[key] = next; i++; }
    }
  }
  return { cmd: cmd ?? "", opts };
}

function dbPath(opts: Record<string, string | boolean>): string {
  const v = opts.db;
  return (typeof v === "string" && v) || process.env.PROMPT_REPLAY_DB || "./prompt-replay.db";
}

/** Deterministic fake adapter for offline use/tests. */
class FakeAdapter implements ModelAdapter {
  async call(prompt: string, input: string, settings: ModelSettings): Promise<ModelCallResult> {
    const h = createHash("sha256").update(prompt + "\n" + input).digest("hex");
    const n = parseInt(h.slice(0, 8), 16);
    const tokens_in = 20 + (n % 80);
    const tokens_out = 10 + ((n >>> 8) % 60);
    return {
      output: `echo:${input}`,
      tokens_in,
      tokens_out,
      latency_ms: 5 + (n % 50),
      model: settings.model ?? "fake-model"
    };
  }
}

async function main(): Promise<void> {
  const { cmd, opts } = parseArgs(process.argv.slice(2));
  if (!cmd || opts.help) usage();
  const db = dbPath(opts);
  const store = new Store(db);

  try {
    switch (cmd) {
      case "list": {
        const versions = store.listPromptVersions();
        console.log(`prompt versions (${versions.length}):`);
        for (const v of versions) console.log(`  #${v.id}  ${v.name}  (${v.created_at})`);
        const cases = store.listTestCases();
        console.log(`test cases (${cases.length}):`);
        for (const c of cases) console.log(`  #${c.id}  v${c.prompt_version_id ?? "-"}  ${c.name}`);
        const runs = store.listRuns();
        console.log(`runs (${runs.length}):`);
        for (const r of runs) console.log(`  #${r.id}  v${r.prompt_version_id}  tc${r.test_case_id ?? "-"}  ${r.tokens_in + r.tokens_out}tok  $${r.cost.toFixed(6)}  ${r.latency_ms}ms`);
        break;
      }
      case "add-version": {
        const name = opts.name as string; const content = opts.content as string;
        if (!name || !content) { console.error("add-version requires --name and --content"); process.exit(2); }
        const v = store.addPromptVersion({ name, content, notes: (opts.notes as string) ?? null });
        console.log(`added prompt version #${v.id}: ${v.name}`);
        break;
      }
      case "add-test": {
        const version = Number(opts.version); const name = opts.name as string; const input = opts.input as string;
        if (!version || !name || !input) { console.error("add-test requires --version, --name and --input"); process.exit(2); }
        const tc = store.addTestCase({ prompt_version_id: version, name, input, expected: (opts.expected as string) ?? null });
        console.log(`added test case #${tc.id} for version #${version}: ${tc.name}`);
        break;
      }
      case "replay": {
        const versionId = Number(opts.version);
        if (!versionId) { console.error("replay requires --version <id>"); process.exit(2); }
        const useFake = opts.fake === true || (opts.base_url == null && opts.baseUrl == null);
        const adapter: ModelAdapter = useFake
          ? new FakeAdapter()
          : new OpenAICompatibleAdapter((opts.base_url as string) ?? (opts.baseUrl as string) ?? "http://localhost:11434/v1");
        const settings: ModelSettings = { model: (opts.model as string) ?? "fake-model" };
        const outcomes = await replayVersion(store, versionId, { adapter, settings });
        for (const o of outcomes) {
          console.log(`run #${o.run.id}  tc${o.run.test_case_id}  ${o.run.tokens_in + o.run.tokens_out}tok  $${o.run.cost.toFixed(6)}  ${o.run.latency_ms}ms${o.cached ? " (cached)" : ""}`);
        }
        console.log(`replayed ${outcomes.length} test case(s) for version #${versionId}`);
        break;
      }
      case "diff": {
        if (opts.baseline_run != null && opts.candidate_run != null) {
          const b = store.getRun(Number(opts.baseline_run)); const c = store.getRun(Number(opts.candidate_run));
          if (!b || !c) { console.error("run not found"); process.exit(2); }
          const d = compareRuns(store, b, c);
          console.log(`run #${b.id} -> #${c.id}`);
          console.log(`  tokens: ${d.tokens_delta >= 0 ? "+" : ""}${d.tokens_delta}  cost: ${d.cost_delta >= 0 ? "+" : ""}${d.cost_delta.toFixed(6)}  latency: ${d.latency_delta_ms >= 0 ? "+" : ""}${d.latency_delta_ms}ms`);
          console.log(`  output identical: ${d.output_diff.identical}  added: ${d.output_diff.added.length}  removed: ${d.output_diff.removed.length}  changed lines: ${d.output_diff.changed}`);
          console.log(`  pass delta: ${d.pass_delta ?? "n/a"}`);
        } else {
          const b = Number(opts.baseline); const c = Number(opts.candidate);
          if (!b || !c) { console.error("diff requires --baseline and --candidate (version ids) or --baseline-run/--candidate-run"); process.exit(2); }
          const d = compareVersions(store, b, c);
          console.log(`version #${b} -> #${c}`);
          console.log(`  runs: ${d.baseline_runs} -> ${d.candidate_runs}`);
          console.log(`  tokens: ${d.tokens_delta >= 0 ? "+" : ""}${d.tokens_delta}  cost: ${d.cost_delta >= 0 ? "+" : ""}${d.cost_delta.toFixed(6)}  latency: ${d.latency_delta_ms >= 0 ? "+" : ""}${d.latency_delta_ms}ms`);
          console.log(`  pass rate: ${d.pass_rate_baseline == null ? "n/a" : (d.pass_rate_baseline * 100).toFixed(1) + "%"} -> ${d.pass_rate_candidate == null ? "n/a" : (d.pass_rate_candidate * 100).toFixed(1) + "%"}`);
          for (const p of d.per_test_case) {
            console.log(`  tc#${p.test_case_id}: runs ${p.baseline_runs}->${p.candidate_runs}  tokens ${p.tokens_delta >= 0 ? "+" : ""}${p.tokens_delta}  cost ${p.cost_delta >= 0 ? "+" : ""}${p.cost_delta.toFixed(6)}  pass ${p.pass_delta == null ? "n/a" : (p.pass_delta >= 0 ? "+" : "") + p.pass_delta.toFixed(2)}`);
          }
          const printFailures = (label: string, failures: Array<{ run_id: number; test_case_id: number | null; expected: string | null; actual: string | null; detail: string | null }>) => {
            if (failures.length === 0) return;
            console.log(`  ${label} failures:`);
            for (const f of failures) {
              console.log(`    run #${f.run_id}${f.test_case_id != null ? ` (tc#${f.test_case_id})` : ""}: expected "${f.expected ?? "(none)"}", got "${f.actual ?? "(none)"}"`);
            }
          };
          printFailures("baseline", d.baseline_failures);
          printFailures("candidate", d.candidate_failures);
        }
        break;
      }
      case "gate": {
        const b = Number(opts.baseline); const c = Number(opts.candidate);
        if (!b || !c) { console.error("gate requires --baseline and --candidate (version ids)"); process.exit(2); }
        const r = gate(store, b, c, {
          maxCostIncreasePct: opts.max_cost_pct != null ? Number(opts.max_cost_pct) : undefined,
          maxTokensIncrease: opts.max_tokens != null ? Number(opts.max_tokens) : undefined,
          maxLatencyIncreaseMs: opts.max_latency_ms != null ? Number(opts.max_latency_ms) : undefined,
          passRateTolerance: opts.pass_tolerance != null ? Number(opts.pass_tolerance) : undefined
        });
        console.log(`gate: version #${b} (baseline) -> #${c} (candidate)`);
        console.log(`  runs: ${r.baseline_runs} -> ${r.candidate_runs}`);
        console.log(`  tokens: ${r.tokens.baseline.mean.toFixed(1)} -> ${r.tokens.candidate.mean.toFixed(1)} (delta ${r.tokens.delta >= 0 ? "+" : ""}${r.tokens.delta.toFixed(1)})`);
        console.log(`  cost:  ${r.cost.baseline.mean.toFixed(6)} -> ${r.cost.candidate.mean.toFixed(6)} (delta ${r.cost.delta >= 0 ? "+" : ""}${r.cost.delta.toFixed(6)})`);
        console.log(`  pass:  ${r.pass_rate.baseline == null ? "n/a" : (r.pass_rate.baseline * 100).toFixed(1) + "%"} -> ${r.pass_rate.candidate == null ? "n/a" : (r.pass_rate.candidate * 100).toFixed(1) + "%"}`);
        const printFailures = (label: string, failures: Array<{ run_id: number; test_case_id: number | null; expected: string | null; actual: string | null; detail: string | null }>) => {
          if (failures.length === 0) return;
          console.log(`  ${label} failures:`);
          for (const f of failures) {
            console.log(`    run #${f.run_id}${f.test_case_id != null ? ` (tc#${f.test_case_id})` : ""}: expected "${f.expected ?? "(none)"}", got "${f.actual ?? "(none)"}"`);
          }
        };
        printFailures("baseline", r.baseline_failures);
        printFailures("candidate", r.candidate_failures);
        if (r.regressions.length === 0) {
          console.log("  PASS");
        } else {
          console.log("  FAIL:");
          for (const reg of r.regressions) console.log(`    - ${reg}`);
          process.exitCode = 1;
        }
        break;
      }
      case "export": {
        const out = opts.out as string;
        if (!out) { console.error("export requires --out <file>"); process.exit(2); }
        const payload = exportToFile(store, out);
        console.log(`exported ${payload.prompt_versions.length} versions, ${payload.test_cases.length} test cases, ${payload.runs.length} runs, ${payload.results.length} results -> ${out}`);
        break;
      }
      case "import": {
        const inFile = opts.in as string;
        if (!inFile) { console.error("import requires --in <file>"); process.exit(2); }
        const res = importFromFile(store, inFile);
        console.log(`imported ${res.prompt_versions} versions, ${res.test_cases} test cases, ${res.runs} runs, ${res.results} results from ${inFile}`);
        break;
      }
      default:
        console.error(`unknown command: ${cmd}`);
        usage();
    }
  } finally {
    store.close();
  }
}

main().catch(err => { console.error(`error: ${err.message}`); process.exit(1); });
