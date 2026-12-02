import { createHash } from "node:crypto";
import type { Store, PromptVersion, TestCase, Run } from "./store.js";

export interface ModelSettings {
  model?: string;
  temperature?: number;
  max_tokens?: number;
  base_url?: string;
  api_key?: string;
  // pricing per 1k tokens (USD)
  price_in_per_1k?: number;
  price_out_per_1k?: number;
}

export interface ModelCallResult {
  output: string;
  tokens_in: number;
  tokens_out: number;
  latency_ms: number;
  model: string;
}

export interface ModelAdapter {
  call(prompt: string, input: string, settings: ModelSettings): Promise<ModelCallResult>;
}

export interface RunOutcome {
  run: Run;
  cached: boolean;
}

export function cacheKey(prompt: string, input: string, settings: ModelSettings): string {
  const norm = JSON.stringify({ prompt, input, settings: { ...settings } });
  return createHash("sha256").update(norm).digest("hex");
}

export function computeCost(tokensIn: number, tokensOut: number, settings: ModelSettings): number {
  const pin = settings.price_in_per_1k ?? 0;
  const pout = settings.price_out_per_1k ?? 0;
  return (tokensIn / 1000) * pin + (tokensOut / 1000) * pout;
}

/** Store-backed replay cache: persists across CLI invocations. */
export class StoreBackedCache implements ReplayCacheLike {
  constructor(private store: Store) {}
  get(key: string): ModelCallResult | undefined { return this.store.getCacheEntry(key); }
  set(key: string, v: ModelCallResult): void { this.store.setCacheEntry(key, v); }
  has(key: string): boolean { return this.store.getCacheEntry(key) !== undefined; }
  clear(): void { /* no-op: cache is persistent */ }
  get size(): number { return this.store.listCacheKeys().length; }
}

export interface ReplayCacheLike {
  get(key: string): ModelCallResult | undefined;
  set(key: string, v: ModelCallResult): void;
  has(key: string): boolean;
  clear(): void;
  readonly size: number;
}

export class ReplayCache implements ReplayCacheLike {
  private map = new Map<string, ModelCallResult>();
  get(key: string): ModelCallResult | undefined { return this.map.get(key); }
  set(key: string, v: ModelCallResult): void { this.map.set(key, v); }
  has(key: string): boolean { return this.map.has(key); }
  clear(): void { this.map.clear(); }
  get size(): number { return this.map.size; }
}

/** OpenAI-compatible chat completions adapter (works with Ollama, OpenAI, etc.) */
export class OpenAICompatibleAdapter implements ModelAdapter {
  constructor(private baseUrl = "http://localhost:11434/v1") {}

  async call(prompt: string, input: string, settings: ModelSettings): Promise<ModelCallResult> {
    const url = `${this.baseUrl.replace(/\/$/, "")}/chat/completions`;
    const body = {
      model: settings.model ?? "llama3",
      messages: [
        { role: "system", content: prompt },
        { role: "user", content: input }
      ],
      temperature: settings.temperature ?? 0,
      max_tokens: settings.max_tokens
    };
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (settings.api_key) headers["authorization"] = `Bearer ${settings.api_key}`;
    const t0 = Date.now();
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    const latency_ms = Date.now() - t0;
    if (!res.ok) throw new Error(`model endpoint ${res.status}: ${await res.text()}`);
    const data = await res.json() as any;
    const output = data?.choices?.[0]?.message?.content ?? "";
    return {
      output,
      tokens_in: data?.usage?.prompt_tokens ?? 0,
      tokens_out: data?.usage?.completion_tokens ?? 0,
      latency_ms,
      model: data?.model ?? settings.model ?? "unknown"
    };
  }
}

export interface ReplayOptions {
  adapter: ModelAdapter;
  settings?: ModelSettings;
  cache?: ReplayCache;
  useCache?: boolean;
  testCaseIds?: number[];
}

export async function replayVersion(store: Store, versionId: number, opts: ReplayOptions): Promise<RunOutcome[]> {
  const version = store.getPromptVersion(versionId);
  if (!version) throw new Error(`prompt version ${versionId} not found`);
  const settings = opts.settings ?? {};
  const cache = opts.cache ?? new StoreBackedCache(store);
  const useCache = opts.useCache !== false;
  let cases = store.listTestCases(versionId);
  if (opts.testCaseIds) {
    const set = new Set(opts.testCaseIds);
    cases = cases.filter(c => set.has(c.id));
  }
  const outcomes: RunOutcome[] = [];
  for (const tc of cases) {
    const key = cacheKey(version.content, tc.input, settings);
    let result: ModelCallResult;
    let cached = false;
    if (useCache && cache.has(key)) {
      result = cache.get(key)!;
      cached = true;
    } else {
      result = await opts.adapter.call(version.content, tc.input, settings);
      if (useCache) cache.set(key, result);
    }
    const cost = computeCost(result.tokens_in, result.tokens_out, settings);
    const run = store.addRun({
      prompt_version_id: version.id,
      test_case_id: tc.id,
      status: "completed",
      output: result.output,
      tokens_in: result.tokens_in,
      tokens_out: result.tokens_out,
      cost,
      latency_ms: result.latency_ms,
      model: result.model,
      settings: JSON.stringify(settings)
    });
    // simple pass/fail: exact match against expected if provided
    if (tc.expected != null) {
      const passed = result.output.trim() === tc.expected.trim();
      const detail = passed
        ? "exact match"
        : `expected "${tc.expected}", got "${result.output}"`;
      store.addResult({ run_id: run.id, passed, detail });
    }
    outcomes.push({ run, cached });
  }
  return outcomes;
}

/** Deterministic offline adapter (hash-based) for demos/tests. */
export class FakeAdapter implements ModelAdapter {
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
