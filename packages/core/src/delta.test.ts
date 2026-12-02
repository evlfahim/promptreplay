import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Store } from "./store.js";
import { diffOutputs, compareRuns, compareVersions } from "./delta.js";

let store: Store;
beforeEach(() => { store = new Store(":memory:"); });
afterEach(() => { store.close(); });

function mkVersion(name: string) {
  return store.addPromptVersion({ name, content: "prompt " + name });
}

describe("diffOutputs", () => {
  it("detects identical outputs", () => {
    const d = diffOutputs("a\nb", "a\nb");
    expect(d.identical).toBe(true);
    expect(d.changed).toBe(0);
  });
  it("detects added/removed lines", () => {
    const d = diffOutputs("a\nb", "a\nc");
    expect(d.identical).toBe(false);
    expect(d.added).toContain("c");
    expect(d.removed).toContain("b");
    expect(d.changed).toBeGreaterThan(0);
  });
});

describe("compareRuns", () => {
  it("computes token/cost/latency deltas and pass delta", () => {
    const v = mkVersion("v1");
    const r1 = store.addRun({ prompt_version_id: v.id, tokens_in: 10, tokens_out: 5, cost: 0.01, latency_ms: 100, output: "hello" });
    const r2 = store.addRun({ prompt_version_id: v.id, tokens_in: 12, tokens_out: 8, cost: 0.02, latency_ms: 150, output: "hello\nworld" });
    store.addResult({ run_id: r1.id, passed: true });
    store.addResult({ run_id: r2.id, passed: true });
    const d = compareRuns(store, r1, r2);
    expect(d.tokens_in_delta).toBe(2);
    expect(d.tokens_out_delta).toBe(3);
    expect(d.tokens_delta).toBe(5);
    expect(d.cost_delta).toBeCloseTo(0.01);
    expect(d.latency_delta_ms).toBe(50);
    expect(d.pass_delta).toBe(0);
    expect(d.output_diff.identical).toBe(false);
  });

  it("returns null pass delta when no results", () => {
    const v = mkVersion("v1");
    const r1 = store.addRun({ prompt_version_id: v.id });
    const r2 = store.addRun({ prompt_version_id: v.id });
    expect(compareRuns(store, r1, r2).pass_delta).toBeNull();
  });
});

describe("compareVersions", () => {
  it("aggregates runs across versions", () => {
    const v1 = mkVersion("v1");
    const v2 = mkVersion("v2");
    const tc = store.addTestCase({ prompt_version_id: v1.id, name: "t", input: "in" });
    const r1 = store.addRun({ prompt_version_id: v1.id, test_case_id: tc.id, tokens_in: 10, tokens_out: 10, cost: 0.01, latency_ms: 100 });
    const r2 = store.addRun({ prompt_version_id: v2.id, test_case_id: tc.id, tokens_in: 20, tokens_out: 20, cost: 0.03, latency_ms: 200 });
    store.addResult({ run_id: r1.id, passed: true });
    store.addResult({ run_id: r2.id, passed: false });
    const d = compareVersions(store, v1.id, v2.id);
    expect(d.baseline_runs).toBe(1);
    expect(d.candidate_runs).toBe(1);
    expect(d.tokens_delta).toBe(20);
    expect(d.cost_delta).toBeCloseTo(0.02);
    expect(d.pass_rate_baseline).toBe(1);
    expect(d.pass_rate_candidate).toBe(0);
    expect(d.pass_rate_delta).toBeCloseTo(-1);
    expect(d.per_test_case).toHaveLength(1);
    expect(d.per_test_case[0].test_case_id).toBe(tc.id);
  });
});

describe("failure details", () => {
  it("collects expected/actual for failing runs", () => {
    const v = mkVersion("v1");
    const tc = store.addTestCase({ prompt_version_id: v.id, name: "t", input: "in", expected: "want" });
    const r = store.addRun({ prompt_version_id: v.id, test_case_id: tc.id, output: "got" });
    store.addResult({ run_id: r.id, passed: false, detail: 'expected "want", got "got"' });
    const d = compareVersions(store, v.id, v.id);
    expect(d.baseline_failures).toHaveLength(1);
    expect(d.baseline_failures[0].expected).toBe("want");
    expect(d.baseline_failures[0].actual).toBe("got");
  });
});
