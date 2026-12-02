import type { Store, Run } from "./store.js";
import { collectFailures, type FailureDetail } from "./delta.js";

export interface NoiseStats {
  count: number;
  mean: number;
  variance: number;
  stddev: number;
  cv: number | null; // coefficient of variation (stddev/mean), null if mean is 0
}

export function noiseStats(values: number[]): NoiseStats {
  const n = values.length;
  if (n === 0) return { count: 0, mean: 0, variance: 0, stddev: 0, cv: null };
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { count: 1, mean, variance: 0, stddev: 0, cv: mean === 0 ? null : 0 };
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1);
  const stddev = Math.sqrt(variance);
  return { count: n, mean, variance, stddev, cv: mean === 0 ? null : stddev / mean };
}

export interface GateOptions {
  /** Max allowed relative cost increase (e.g. 0.05 = 5%). Default 0 (any increase fails). */
  maxCostIncreasePct?: number;
  /** Max allowed absolute token increase (tokens_in+tokens_out per run). Default 0. */
  maxTokensIncrease?: number;
  /** Max allowed latency increase in ms (per run). Default Infinity. */
  maxLatencyIncreaseMs?: number;
  /** Allowed pass-rate drop (e.g. 0.05 = 5 points). Default 0. */
  passRateTolerance?: number;
  /** Noise factor: candidate mean must exceed baseline mean + k*baseline stddev to count as worse. Default 1. */
  noiseFactor?: number;
}

export interface GateResult {
  ok: boolean;
  regressions: string[];
  baseline_version_id: number;
  candidate_version_id: number;
  baseline_runs: number;
  candidate_runs: number;
  tokens: { baseline: NoiseStats; candidate: NoiseStats; delta: number };
  cost: { baseline: NoiseStats; candidate: NoiseStats; delta: number };
  latency: { baseline: NoiseStats; candidate: NoiseStats; delta: number };
  pass_rate: { baseline: number | null; candidate: number | null; delta: number | null };
  must_pass_failures: Array<{ test_case_id: number; baseline_pass: number; candidate_pass: number }>;
  baseline_failures: FailureDetail[];
  candidate_failures: FailureDetail[];
}

function passOf(store: Store, runId: number): boolean | null {
  const rs = store.listResultsForRun(runId);
  if (rs.length === 0) return null;
  return rs.some(r => r.passed === 1);
}

function passRate(store: Store, runs: Run[]): number | null {
  const vals = runs.map(r => passOf(store, r.id)).filter(v => v != null) as boolean[];
  if (vals.length === 0) return null;
  return vals.filter(Boolean).length / vals.length;
}

function perRunTokens(r: Run): number { return r.tokens_in + r.tokens_out; }

export function gate(store: Store, baselineVersionId: number, candidateVersionId: number, opts: GateOptions = {}): GateResult {
  if (!store.getPromptVersion(baselineVersionId)) throw new Error(`prompt version ${baselineVersionId} not found`);
  if (!store.getPromptVersion(candidateVersionId)) throw new Error(`prompt version ${candidateVersionId} not found`);
  const maxCostIncreasePct = opts.maxCostIncreasePct ?? 0;
  const maxTokensIncrease = opts.maxTokensIncrease ?? 0;
  const maxLatencyIncreaseMs = opts.maxLatencyIncreaseMs ?? Infinity;
  const passRateTolerance = opts.passRateTolerance ?? 0;
  const noiseFactor = opts.noiseFactor ?? 1;

  const baselineRuns = store.listRuns({ prompt_version_id: baselineVersionId });
  const candidateRuns = store.listRuns({ prompt_version_id: candidateVersionId });

  const bTok = noiseStats(baselineRuns.map(perRunTokens));
  const cTok = noiseStats(candidateRuns.map(perRunTokens));
  const bCost = noiseStats(baselineRuns.map(r => r.cost));
  const cCost = noiseStats(candidateRuns.map(r => r.cost));
  const bLat = noiseStats(baselineRuns.map(r => r.latency_ms));
  const cLat = noiseStats(candidateRuns.map(r => r.latency_ms));
  const bPass = passRate(store, baselineRuns);
  const cPass = passRate(store, candidateRuns);

  const regressions: string[] = [];

  // Cost regression (noise-aware: candidate mean must exceed baseline mean + k*stddev, or exceed allowed pct)
  if (cCost.mean > bCost.mean * (1 + maxCostIncreasePct)) {
    const noiseBound = bCost.mean + noiseFactor * bCost.stddev;
    if (cCost.mean > noiseBound || maxCostIncreasePct === 0) {
      regressions.push(`cost increased: ${bCost.mean.toFixed(6)} -> ${cCost.mean.toFixed(6)} (delta ${(cCost.mean - bCost.mean).toFixed(6)})`);
    }
  }

  // Token regression
  if (cTok.mean > bTok.mean + maxTokensIncrease) {
    const noiseBound = bTok.mean + noiseFactor * bTok.stddev;
    if (cTok.mean > noiseBound || maxTokensIncrease === 0) {
      regressions.push(`tokens increased: ${bTok.mean.toFixed(1)} -> ${cTok.mean.toFixed(1)} (delta ${(cTok.mean - bTok.mean).toFixed(1)})`);
    }
  }

  // Latency regression
  if (cLat.mean > bLat.mean + maxLatencyIncreaseMs) {
    regressions.push(`latency increased: ${bLat.mean.toFixed(1)}ms -> ${cLat.mean.toFixed(1)}ms`);
  }

  // Pass-rate regression
  if (bPass != null && cPass != null && cPass < bPass - passRateTolerance) {
    regressions.push(`pass rate dropped: ${(bPass * 100).toFixed(1)}% -> ${(cPass * 100).toFixed(1)}%`);
  }

  // Must-pass: test cases where baseline passed 100% and candidate fails at least one run
  const tcIds = new Set<number>();
  for (const r of [...baselineRuns, ...candidateRuns]) if (r.test_case_id != null) tcIds.add(r.test_case_id);
  const mustPassFailures: GateResult["must_pass_failures"] = [];
  for (const tcId of [...tcIds].sort((a, b) => a - b)) {
    const br = baselineRuns.filter(r => r.test_case_id === tcId);
    const cr = candidateRuns.filter(r => r.test_case_id === tcId);
    const bP = passRate(store, br);
    const cP = passRate(store, cr);
    if (bP != null && bP >= 1 && cP != null && cP < 1) {
      mustPassFailures.push({ test_case_id: tcId, baseline_pass: bP, candidate_pass: cP });
      regressions.push(`must-pass test case #${tcId} regressed: ${(bP * 100).toFixed(0)}% -> ${(cP * 100).toFixed(0)}%`);
    }
  }

  const baseline_failures = collectFailures(store, baselineRuns);
  const candidate_failures = collectFailures(store, candidateRuns);

  return {
    ok: regressions.length === 0,
    regressions,
    baseline_version_id: baselineVersionId,
    candidate_version_id: candidateVersionId,
    baseline_runs: baselineRuns.length,
    candidate_runs: candidateRuns.length,
    tokens: { baseline: bTok, candidate: cTok, delta: cTok.mean - bTok.mean },
    cost: { baseline: bCost, candidate: cCost, delta: cCost.mean - bCost.mean },
    latency: { baseline: bLat, candidate: cLat, delta: cLat.mean - bLat.mean },
    pass_rate: { baseline: bPass, candidate: cPass, delta: bPass == null || cPass == null ? null : cPass - bPass },
    must_pass_failures: mustPassFailures,
    baseline_failures,
    candidate_failures
  };
}
