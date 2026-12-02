import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Store } from "./store.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("Store", () => {
  let store: Store;
  beforeEach(() => { store = new Store(":memory:"); });
  afterEach(() => { store.close(); });

  it("adds and retrieves prompt versions", () => {
    const v = store.addPromptVersion({ name: "v1", content: "hello", notes: "n" });
    expect(v.id).toBeGreaterThan(0);
    expect(store.getPromptVersion(v.id)?.content).toBe("hello");
    expect(store.listPromptVersions()).toHaveLength(1);
  });

  it("adds and lists test cases filtered by version", () => {
    const v = store.addPromptVersion({ name: "v1", content: "c" });
    const tc = store.addTestCase({ prompt_version_id: v.id, name: "t1", input: "in", expected: "out" });
    store.addTestCase({ name: "t2", input: "in2" });
    expect(store.listTestCases(v.id)).toHaveLength(1);
    expect(store.listTestCases()).toHaveLength(2);
    expect(store.getTestCase(tc.id)?.expected).toBe("out");
  });

  it("adds runs and results, cascades on version delete", () => {
    const v = store.addPromptVersion({ name: "v1", content: "c" });
    const tc = store.addTestCase({ prompt_version_id: v.id, name: "t", input: "i" });
    const run = store.addRun({ prompt_version_id: v.id, test_case_id: tc.id, output: "o", tokens_in: 10, tokens_out: 5, cost: 0.001, latency_ms: 42 });
    const res = store.addResult({ run_id: run.id, passed: true, score: 1.0, detail: "ok" });
    expect(res.passed).toBe(1);
    expect(store.listResultsForRun(run.id)).toHaveLength(1);
    expect(store.listRuns({ prompt_version_id: v.id })).toHaveLength(1);
    expect(store.listRuns({ test_case_id: tc.id })).toHaveLength(1);
    store.deletePromptVersion(v.id);
    expect(store.listRuns()).toHaveLength(0);
    expect(store.listResultsForRun(run.id)).toHaveLength(0);
  });

  it("persists to a file", () => {
    const tmp = path.join(os.tmpdir(), `pr-test-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
    const s1 = new Store(tmp);
    s1.addPromptVersion({ name: "v", content: "c" });
    s1.close();
    const s2 = new Store(tmp);
    expect(s2.listPromptVersions()).toHaveLength(1);
    s2.close();
    fs.unlinkSync(tmp);
  });
});
