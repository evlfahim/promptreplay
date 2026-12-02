import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store } from "./store.js";
import { exportData, exportToFile, importData, importFromFile, loadExportFile } from "./export.js";

describe("export/import", () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "pr-export-")); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  function seed(store: Store) {
    const v = store.addPromptVersion({ name: "v1", content: "hello", notes: "n" });
    const tc = store.addTestCase({ prompt_version_id: v.id, name: "t1", input: "in", expected: "out" });
    const r = store.addRun({ prompt_version_id: v.id, test_case_id: tc.id, output: "out", tokens_in: 10, tokens_out: 5, cost: 0.001, latency_ms: 42, model: "m", settings: "{}" });
    store.addResult({ run_id: r.id, passed: true, score: 1, detail: "ok" });
    return { v, tc, r };
  }

  it("round-trips data with id remapping", () => {
    const s1 = new Store(":memory:");
    const { v, tc, r } = seed(s1);
    const payload = exportData(s1);
    expect(payload.prompt_versions).toHaveLength(1);
    expect(payload.runs).toHaveLength(1);
    expect(payload.results).toHaveLength(1);

    const s2 = new Store(":memory:");
    const res = importData(s2, payload);
    expect(res).toEqual({ prompt_versions: 1, test_cases: 1, runs: 1, results: 1 });
    const v2 = s2.listPromptVersions()[0];
    expect(v2.name).toBe("v1");
    const tc2 = s2.listTestCases()[0];
    expect(tc2.prompt_version_id).toBe(v2.id);
    const r2 = s2.listRuns()[0];
    expect(r2.prompt_version_id).toBe(v2.id);
    expect(r2.test_case_id).toBe(tc2.id);
    expect(s2.listResultsForRun(r2.id)[0].passed).toBe(1);
    s1.close(); s2.close();
  });

  it("file round-trip via exportToFile/importFromFile", () => {
    const s1 = new Store(":memory:");
    seed(s1);
    const p = join(dir, "export.json");
    exportToFile(s1, p);
    const loaded = loadExportFile(p);
    expect(loaded.format).toBe("prompt-replay");
    const s2 = new Store(":memory:");
    const res = importFromFile(s2, p);
    expect(res.runs).toBe(1);
    s1.close(); s2.close();
  });

  it("rejects invalid export files", () => {
    const p = join(dir, "bad.json");
    require("node:fs").writeFileSync(p, JSON.stringify({ format: "other" }));
    expect(() => loadExportFile(p)).toThrow();
  });
});
