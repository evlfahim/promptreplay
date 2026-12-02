import type { Store, Run, Result } from "./store.js";

export interface RunDelta {
  kind: "run";
  baseline: Run;
  candidate: Run;
  tokens_in_delta: number;
  tokens_out_delta: number;
  tokens_delta: number;
  cost_delta: number;
  latency_delta_ms: number;
  output_diff: OutputDiff;
  pass_delta: number | null; // candidate passed - baseline passed (null if no results)
}

export interface OutputDiff {
  identical: boolean;
  added: string[];
  removed: string[];
  changed: number;
}

export interface FailureDetail {
  run_id: number;
  test_case_id: number | null;
  expected: string | null;
  actual: string | null;
  detail: string | null;
}

/** Collect failing runs (with expected/actual) for a set of runs. */
export function collectFailures(store: Store, runs: Run[]): FailureDetail[] {
  const out: FailureDetail[] = [];
  for (const r of runs) {
    const rs = store.listResultsForRun(r.id);
    for (const res of rs) {
      if (res.passed === 1) continue;
      const tc = r.test_case_id != null ? store.getTestCase(r.test_case_id) : undefined;
      out.push({ run_id: r.id, test_case_id: r.test_case_id, expected: tc?.expected ?? null, actual: r.output, detail: res.detail });
    }
  }
  return out;
}

export interface VersionDelta {
  kind: "version";
  baseline_version_id: number;
  candidate_version_id: number;
  baseline_runs: number;
  candidate_runs: number;
  tokens_in_delta: number;
  tokens_out_delta: number;
  tokens_delta: number;
  cost_delta: number;
  latency_delta_ms: number;
  pass_rate_baseline: number | null;
  pass_rate_candidate: number | null;
  pass_rate_delta: number | null;
  per_test_case: Array<{ test_case_id: number; baseline_runs: number; candidate_runs: number; tokens_delta: number; cost_delta: number; pass_delta: number | null }>;
  baseline_failures: FailureDetail[];
  candidate_failures: FailureDetail[];
}

/** Line-based diff between two outputs. */
export function diffOutputs(a: string, b: string): OutputDiff {
  const al = a.split(/\r?\n/);
  const bl = b.split(/\r?\n/);
  const setB = new Set(bl);
  const setA = new Set(al);
  const removed = al.filter(l => !setB.has(l));
  const added = bl.filter(l => !setA.has(l));
  const max = Math.max(al.length, bl.length);
  let changed = 0;
  for (let i = 0; i < max; i++) if (al[i] !== bl[i]) changed++;
  return { identical: a === b, added, removed, changed };
}

function passOf(store: Store, runId: number): boolean | null {
  const rs = store.listResultsForRun(runId);
  if (rs.length === 0) return null;
  return rs.some(r => r.passed === 1);
}

export function compareRuns(store: Store, baseline: Run, candidate: Run): RunDelta {
  const bp = passOf(store, baseline.id);
  const cp = passOf(store, candidate.id);
  return {
    kind: "run",
    baseline,
    candidate,
    tokens_in_delta: candidate.tokens_in - baseline.tokens_in,
    tokens_out_delta: candidate.tokens_out - baseline.tokens_out,
    tokens_delta: (candidate.tokens_in + candidate.tokens_out) - (baseline.tokens_in + baseline.tokens_out),
    cost_delta: candidate.cost - baseline.cost,
    latency_delta_ms: candidate.latency_ms - baseline.latency_ms,
    output_diff: diffOutputs(baseline.output ?? "", candidate.output ?? ""),
    pass_delta: bp == null || cp == null ? null : (cp ? 1 : 0) - (bp ? 1 : 0)
  };
}

function mean(nums: number[]): number {
  return nums.length === 0 ? 0 : nums.reduce((a, b) => a + b, 0) / nums.length;
}

function passRate(store: Store, runs: Run[]): number | null {
  const vals = runs.map(r => passOf(store, r.id)).filter(v => v != null) as boolean[];
  if (vals.length === 0) return null;
  return vals.filter(Boolean).length / vals.length;
}

export function compareVersions(store: Store, baselineVersionId: number, candidateVersionId: number): VersionDelta {
  if (!store.getPromptVersion(baselineVersionId)) throw new Error(`prompt version ${baselineVersionId} not found`);
  if (!store.getPromptVersion(candidateVersionId)) throw new Error(`prompt version ${candidateVersionId} not found`);
  const baselineRuns = store.listRuns({ prompt_version_id: baselineVersionId });
  const candidateRuns = store.listRuns({ prompt_version_id: candidateVersionId });
  const sum = (rs: Run[], f: (r: Run) => number) => rs.reduce((a, r) => a + f(r), 0);
  const bTok = sum(baselineRuns, r => r.tokens_in + r.tokens_out);
  const cTok = sum(candidateRuns, r => r.tokens_in + r.tokens_out);
  const bCost = sum(baselineRuns, r => r.cost);
  const cCost = sum(candidateRuns, r => r.cost);
  const bLat = sum(baselineRuns, r => r.latency_ms);
  const cLat = sum(candidateRuns, r => r.latency_ms);
  const bIn = sum(baselineRuns, r => r.tokens_in);
  const cIn = sum(candidateRuns, r => r.tokens_in);
  const bOut = sum(baselineRuns, r => r.tokens_out);
  const cOut = sum(candidateRuns, r => r.tokens_out);
  const bPass = passRate(store, baselineRuns);
  const cPass = passRate(store, candidateRuns);

  const tcIds = new Set<number>();
  for (const r of [...baselineRuns, ...candidateRuns]) if (r.test_case_id != null) tcIds.add(r.test_case_id);
  const per_test_case = [...tcIds].sort((a, b) => a - b).map(tcId => {
    const br = baselineRuns.filter(r => r.test_case_id === tcId);
    const cr = candidateRuns.filter(r => r.test_case_id === tcId);
    const bP = passRate(store, br);
    const cP = passRate(store, cr);
    return {
      test_case_id: tcId,
      baseline_runs: br.length,
      candidate_runs: cr.length,
      tokens_delta: sum(cr, r => r.tokens_in + r.tokens_out) - sum(br, r => r.tokens_in + r.tokens_out),
      cost_delta: sum(cr, r => r.cost) - sum(br, r => r.cost),
      pass_delta: bP == null || cP == null ? null : cP - bP
    };
  });

  const baseline_failures = collectFailures(store, baselineRuns);
  const candidate_failures = collectFailures(store, candidateRuns);

  return {
    kind: "version",
    baseline_version_id: baselineVersionId,
    candidate_version_id: candidateVersionId,
    baseline_runs: baselineRuns.length,
    candidate_runs: candidateRuns.length,
    tokens_in_delta: cIn - bIn,
    tokens_out_delta: cOut - bOut,
    tokens_delta: cTok - bTok,
    cost_delta: cCost - bCost,
    latency_delta_ms: cLat - bLat,
    pass_rate_baseline: bPass,
    pass_rate_candidate: cPass,
    pass_rate_delta: bPass == null || cPass == null ? null : cPass - bPass,
    per_test_case,
    baseline_failures,
    candidate_failures
  };
}

export { mean };
