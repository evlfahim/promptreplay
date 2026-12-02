import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Store } from "./store.js";
import { noiseStats, gate } from "./gate.js";

describe("noiseStats", () => {
  it("handles empty", () => {
    expect(noiseStats([])).toEqual({ count: 0, mean: 0, variance: 0, stddev: 0, cv: null });
  });
  it("handles single value", () => {
    const s = noiseStats([5]);
    expect(s.mean).toBe(5);
    expect(s.variance).toBe(0);
  });
  it("computes mean/variance/stddev", () => {
    const s = noiseStats([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(s.mean).toBeCloseTo(5);
    expect(s.variance).toBeCloseTo(32/7);
    expect(s.stddev).toBeCloseTo(Math.sqrt(32/7));
  });
});

describe("gate", () => {
  let store: Store;
  beforeEach(() => { store = new Store(":memory:"); });
  afterEach(() => { store.close(); });

  function addRunWithResult(versionId: number, tcId: number | null, tokens: number, cost: number, latency: number, passed: boolean) {
    const run = store.addRun({ prompt_version_id: versionId, test_case_id: tcId, tokens_in: tokens, tokens_out: 0, cost, latency_ms: latency });
    store.addResult({ run_id: run.id, passed });
    return run;
  }

  it("passes when candidate is equal", () => {
    const v = store.addPromptVersion({ name: "v", content: "c" });
    const tc = store.addTestCase({ prompt_version_id: v.id, name: "t", input: "i" });
    addRunWithResult(v.id, tc.id, 10, 0.01, 100, true);
    addRunWithResult(v.id, tc.id, 10, 0.01, 100, true);
    const r = gate(store, v.id, v.id);
    expect(r.ok).toBe(true);
    expect(r.regressions).toHaveLength(0);
  });

  it("fails on cost increase", () => {
    const b = store.addPromptVersion({ name: "b", content: "c" });
    const c = store.addPromptVersion({ name: "c", content: "c" });
    addRunWithResult(b.id, null, 10, 0.01, 100, true);
    addRunWithResult(c.id, null, 10, 0.02, 100, true);
    const r = gate(store, b.id, c.id);
    expect(r.ok).toBe(false);
    expect(r.regressions.some(x => x.startsWith("cost"))).toBe(true);
  });

  it("fails on pass-rate drop", () => {
    const b = store.addPromptVersion({ name: "b", content: "c" });
    const c = store.addPromptVersion({ name: "c", content: "c" });
    addRunWithResult(b.id, null, 10, 0.01, 100, true);
    addRunWithResult(c.id, null, 10, 0.01, 100, false);
    const r = gate(store, b.id, c.id);
    expect(r.ok).toBe(false);
    expect(r.regressions.some(x => x.startsWith("pass rate"))).toBe(true);
  });

  it("fails on must-pass test case regression", () => {
    const b = store.addPromptVersion({ name: "b", content: "c" });
    const c = store.addPromptVersion({ name: "c", content: "c" });
    const tc = store.addTestCase({ prompt_version_id: b.id, name: "t", input: "i" });
    addRunWithResult(b.id, tc.id, 10, 0.01, 100, true);
    addRunWithResult(c.id, tc.id, 10, 0.01, 100, false);
    const r = gate(store, b.id, c.id);
    expect(r.ok).toBe(false);
    expect(r.must_pass_failures).toHaveLength(1);
    expect(r.must_pass_failures[0].test_case_id).toBe(tc.id);
  });

  it("ignores noise within tolerance", () => {
    const b = store.addPromptVersion({ name: "b", content: "c" });
    const c = store.addPromptVersion({ name: "c", content: "c" });
    // baseline: 10, 12, 14 (mean 12, stddev ~2)
    addRunWithResult(b.id, null, 10, 0.01, 100, true);
    addRunWithResult(b.id, null, 12, 0.01, 100, true);
    addRunWithResult(b.id, null, 14, 0.01, 100, true);
    // candidate: 12, 13 (mean 12.5, within noise bound)
    addRunWithResult(c.id, null, 12, 0.01, 100, true);
    addRunWithResult(c.id, null, 13, 0.01, 100, true);
    const r = gate(store, b.id, c.id, { maxCostIncreasePct: 0.1, maxTokensIncrease: 1, noiseFactor: 2 });
    expect(r.ok).toBe(true);
  });
});

describe("gate missing versions", () => {
  let store: Store;
  beforeEach(() => { store = new Store(":memory:"); });
  afterEach(() => { store.close(); });

  it("throws when baseline is missing", () => {
    const v = store.addPromptVersion({ name: "v", content: "c" });
    expect(() => gate(store, 999, v.id)).toThrow(/999/);
  });

  it("throws when candidate is missing", () => {
    const v = store.addPromptVersion({ name: "v", content: "c" });
    expect(() => gate(store, v.id, 999)).toThrow(/999/);
  });
});
