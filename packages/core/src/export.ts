import { readFileSync, writeFileSync } from "node:fs";
import { Store, type PromptVersion, type TestCase, type Run, type Result } from "./store.js";

export const EXPORT_FORMAT_VERSION = 1;

export interface ExportPayload {
  format: "prompt-replay";
  format_version: number;
  exported_at: string;
  prompt_versions: PromptVersion[];
  test_cases: TestCase[];
  runs: Run[];
  results: Result[];
}

export function exportData(store: Store): ExportPayload {
  const prompt_versions = store.listPromptVersions();
  const test_cases = store.listTestCases();
  const runs = store.listRuns();
  const results: Result[] = [];
  for (const r of runs) results.push(...store.listResultsForRun(r.id));
  return {
    format: "prompt-replay",
    format_version: EXPORT_FORMAT_VERSION,
    exported_at: new Date().toISOString(),
    prompt_versions,
    test_cases,
    runs,
    results
  };
}

export function exportToFile(store: Store, path: string): ExportPayload {
  const payload = exportData(store);
  writeFileSync(path, JSON.stringify(payload, null, 2));
  return payload;
}

export function loadExportFile(path: string): ExportPayload {
  const raw = JSON.parse(readFileSync(path, "utf8"));
  if (!raw || raw.format !== "prompt-replay") throw new Error("not a prompt-replay export file");
  if (typeof raw.format_version !== "number" || raw.format_version > EXPORT_FORMAT_VERSION) {
    throw new Error(`unsupported export format_version: ${raw.format_version}`);
  }
  if (!Array.isArray(raw.prompt_versions) || !Array.isArray(raw.test_cases) || !Array.isArray(raw.runs) || !Array.isArray(raw.results)) {
    throw new Error("export file missing required arrays");
  }
  return raw as ExportPayload;
}

export interface ImportResult {
  prompt_versions: number;
  test_cases: number;
  runs: number;
  results: number;
}

/** Import an export payload into a store, remapping ids. Appends; does not delete existing data. */
export function importData(store: Store, payload: ExportPayload): ImportResult {
  const versionMap = new Map<number, number>();
  const testCaseMap = new Map<number, number>();
  const runMap = new Map<number, number>();

  for (const v of payload.prompt_versions) {
    const nv = store.addPromptVersion({ name: v.name, content: v.content, notes: v.notes });
    versionMap.set(v.id, nv.id);
  }
  for (const tc of payload.test_cases) {
    const nv = tc.prompt_version_id != null ? versionMap.get(tc.prompt_version_id) ?? null : null;
    const nt = store.addTestCase({ prompt_version_id: nv, name: tc.name, input: tc.input, expected: tc.expected });
    testCaseMap.set(tc.id, nt.id);
  }
  for (const r of payload.runs) {
    const nv = versionMap.get(r.prompt_version_id);
    if (nv == null) throw new Error(`run #${r.id} references unknown prompt version #${r.prompt_version_id}`);
    const ntc = r.test_case_id != null ? testCaseMap.get(r.test_case_id) ?? null : null;
    const nr = store.addRun({
      prompt_version_id: nv,
      test_case_id: ntc,
      status: r.status,
      output: r.output,
      tokens_in: r.tokens_in,
      tokens_out: r.tokens_out,
      cost: r.cost,
      latency_ms: r.latency_ms,
      model: r.model,
      settings: r.settings
    });
    runMap.set(r.id, nr.id);
  }
  let resultCount = 0;
  for (const res of payload.results) {
    const nr = runMap.get(res.run_id);
    if (nr == null) continue;
    store.addResult({ run_id: nr, passed: res.passed !== 0, score: res.score, detail: res.detail });
    resultCount++;
  }
  return {
    prompt_versions: versionMap.size,
    test_cases: testCaseMap.size,
    runs: runMap.size,
    results: resultCount
  };
}

export function importFromFile(store: Store, path: string): ImportResult {
  return importData(store, loadExportFile(path));
}
