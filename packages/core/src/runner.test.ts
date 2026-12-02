import { describe, it, expect } from "vitest";
import { Store } from "./store.js";
import { replayVersion, cacheKey, computeCost, ReplayCache, type ModelAdapter, type ModelCallResult } from "./runner.js";

class FakeAdapter implements ModelAdapter {
  calls = 0;
  async call(_p: string, input: string, _s: any): Promise<ModelCallResult> {
    this.calls++;
    return { output: `echo:${input}`, tokens_in: 10, tokens_out: 5, latency_ms: 1, model: "fake" };
  }
}

describe("runner", () => {
  it("replays a version against its suite and records runs", async () => {
    const store = new Store(":memory:");
    const v = store.addPromptVersion({ name: "v1", content: "You are helpful" });
    store.addTestCase({ prompt_version_id: v.id, name: "t1", input: "hello", expected: "echo:hello" });
    store.addTestCase({ prompt_version_id: v.id, name: "t2", input: "world" });
    const adapter = new FakeAdapter();
    const outcomes = await replayVersion(store, v.id, { adapter, settings: { price_in_per_1k: 0.001, price_out_per_1k: 0.002 } });
    expect(outcomes).toHaveLength(2);
    expect(adapter.calls).toBe(2);
    expect(outcomes[0].run.tokens_in).toBe(10);
    expect(outcomes[0].run.cost).toBeCloseTo(0.001 * 0.01 + 0.002 * 0.005, 10);
    const results = store.listResultsForRun(outcomes[0].run.id);
    expect(results[0].passed).toBe(1);
    store.close();
  });

  it("uses cache on repeated replay", async () => {
    const store = new Store(":memory:");
    const v = store.addPromptVersion({ name: "v1", content: "p" });
    store.addTestCase({ prompt_version_id: v.id, name: "t", input: "x" });
    const adapter = new FakeAdapter();
    const cache = new ReplayCache();
    const o1 = await replayVersion(store, v.id, { adapter, cache });
    const o2 = await replayVersion(store, v.id, { adapter, cache });
    expect(adapter.calls).toBe(1);
    expect(o1[0].cached).toBe(false);
    expect(o2[0].cached).toBe(true);
    store.close();
  });

  it("cacheKey is stable and settings-sensitive", () => {
    const a = cacheKey("p", "i", { temperature: 0 });
    const b = cacheKey("p", "i", { temperature: 0 });
    const c = cacheKey("p", "i", { temperature: 1 });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("computeCost applies per-1k pricing", () => {
    expect(computeCost(1000, 500, { price_in_per_1k: 0.01, price_out_per_1k: 0.02 })).toBeCloseTo(0.02);
  });
});
