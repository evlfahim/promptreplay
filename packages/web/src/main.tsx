import React, { useEffect, useState, useCallback } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

interface Version { id: number; name: string; content: string; notes: string | null; created_at: string; test_cases: number; runs: number; }
interface TestCase { id: number; prompt_version_id: number | null; name: string; input: string; expected: string | null; }
interface Run { id: number; prompt_version_id: number; test_case_id: number | null; status: string; output: string | null; tokens_in: number; tokens_out: number; cost: number; latency_ms: number; model: string | null; created_at: string; }
interface Failure { run_id: number; test_case_id: number | null; expected: string | null; actual: string | null; detail: string | null; }
interface VersionDelta { kind: string; baseline_version_id: number; candidate_version_id: number; baseline_runs: number; candidate_runs: number; tokens_delta: number; cost_delta: number; latency_delta_ms: number; pass_rate_baseline: number | null; pass_rate_candidate: number | null; pass_rate_delta: number | null; per_test_case: Array<{ test_case_id: number; baseline_runs: number; candidate_runs: number; tokens_delta: number; cost_delta: number; pass_delta: number | null }>; baseline_failures: Failure[]; candidate_failures: Failure[]; }
interface GateResult { ok: boolean; regressions: string[]; baseline_failures: Failure[]; candidate_failures: Failure[]; baseline_runs: number; candidate_runs: number; tokens: { baseline: { mean: number }; candidate: { mean: number }; delta: number }; cost: { baseline: { mean: number }; candidate: { mean: number }; delta: number }; pass_rate: { baseline: number | null; candidate: number | null; delta: number | null }; }

async function api(path: string, opts?: RequestInit) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? r.statusText);
  return r.json();
}

const fmt = (n: number, d = 2) => n.toFixed(d);
const sign = (n: number, d = 2) => (n >= 0 ? "+" : "") + n.toFixed(d);

function App() {
  const [versions, setVersions] = useState<Version[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [baseline, setBaseline] = useState<number | null>(null);
  const [candidate, setCandidate] = useState<number | null>(null);
  const [delta, setDelta] = useState<VersionDelta | null>(null);
  const [gateRes, setGateRes] = useState<GateResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const v = await api("/api/versions");
      setVersions(v);
      const r = await api("/api/runs");
      setRuns(r);
      if (selected == null && v.length) setSelected(v[0].id);
      if (baseline == null && v.length >= 2) { setBaseline(v[1].id); setCandidate(v[0].id); }
      else if (baseline == null && v.length >= 1) setBaseline(v[0].id);
      if (candidate == null && v.length >= 1) setCandidate(v[0].id);
    } catch (e: any) { setError(e.message); }
  }, [selected, baseline, candidate]);

  useEffect(() => { refresh(); }, []);

  useEffect(() => {
    if (baseline && candidate && baseline !== candidate) {
      api(`/api/diff?baseline=${baseline}&candidate=${candidate}`).then(setDelta).catch(() => setDelta(null));
      api(`/api/gate?baseline=${baseline}&candidate=${candidate}`).then(setGateRes).catch(() => setGateRes(null));
    } else { setDelta(null); setGateRes(null); }
  }, [baseline, candidate]);

  async function doReplay(id: number) {
    setBusy(true); setError(null);
    try { await api("/api/replay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ versionId: id }) }); await refresh(); }
    catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  }

  const sel = versions.find(v => v.id === selected);
  const selRuns = runs.filter(r => r.prompt_version_id === selected);

  return (
    <div className="app">
      <header>
        <h1>PromptReplay</h1>
        <p>Local-first prompt replay — token/cost/output deltas and one-click replays</p>
      </header>
      {error && <div className="error">{error}</div>}

      <section className="grid">
        <div className="card">
          <h2>Versions</h2>
          {versions.length === 0 && <p className="muted">No versions yet. Add one via the CLI:<br/><code>prompt-replay add-version --name v1 --content "..."</code></p>}
          <ul className="versions">
            {versions.map(v => (
              <li key={v.id} className={v.id === selected ? "active" : ""} onClick={() => setSelected(v.id)}>
                <div className="v-name">#{v.id} {v.name}</div>
                <div className="v-meta">{v.test_cases} tests · {v.runs} runs</div>
              </li>
            ))}
          </ul>
        </div>

        <div className="card">
          <h2>Selected version</h2>
          {sel ? (
            <>
              <div className="v-name">#{sel.id} {sel.name}</div>
              <pre className="content">{sel.content}</pre>
              {sel.notes && <p className="muted">{sel.notes}</p>}
              <button className="btn" disabled={busy} onClick={() => doReplay(sel.id)}>{busy ? "Replaying…" : "▶ Replay"}</button>
            </>
          ) : <p className="muted">Select a version</p>}
        </div>

        <div className="card">
          <h2>Run timeline</h2>
          {selRuns.length === 0 && <p className="muted">No runs yet.</p>}
          <ul className="timeline">
            {[...selRuns].reverse().map(r => (
              <li key={r.id} className="run">
                <div className="run-head"><span>#{r.id}</span><span className="muted">{r.created_at}</span></div>
                <div className="run-meta">{r.tokens_in + r.tokens_out}tok · ${fmt(r.cost, 6)} · {r.latency_ms}ms</div>
                {r.output && <pre className="output">{r.output}</pre>}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="card">
        <h2>Delta &amp; gate</h2>
        <div className="selectors">
          <label>Baseline <select value={baseline ?? ""} onChange={e => setBaseline(Number(e.target.value))}>{versions.map(v => <option key={v.id} value={v.id}>#{v.id} {v.name}</option>)}</select></label>
          <label>Candidate <select value={candidate ?? ""} onChange={e => setCandidate(Number(e.target.value))}>{versions.map(v => <option key={v.id} value={v.id}>#{v.id} {v.name}</option>)}</select></label>
        </div>
        {delta ? (
          <div className="delta-grid">
            <div><div className="label">Tokens</div><div className="value">{sign(delta.tokens_delta, 0)}</div></div>
            <div><div className="label">Cost</div><div className="value">{sign(delta.cost_delta, 6)}</div></div>
            <div><div className="label">Latency</div><div className="value">{sign(delta.latency_delta_ms, 0)}ms</div></div>
            <div><div className="label">Pass rate</div><div className="value">{delta.pass_rate_baseline == null ? "n/a" : (delta.pass_rate_baseline*100).toFixed(1)+"%"} → {delta.pass_rate_candidate == null ? "n/a" : (delta.pass_rate_candidate*100).toFixed(1)+"%"}</div></div>
          </div>
        ) : <p className="muted">Pick two different versions to compare.</p>}
        {delta && (delta.baseline_failures.length > 0 || delta.candidate_failures.length > 0) && (
          <div className="failures">
            {delta.baseline_failures.length > 0 && <div><strong>Baseline failures</strong>{delta.baseline_failures.map((f, i) => <div key={i} className="failure">run #{f.run_id}{f.test_case_id != null ? ` (tc#${f.test_case_id})` : ""}: expected "{f.expected ?? "(none)"}", got "{f.actual ?? "(none)"}"</div>)}</div>}
            {delta.candidate_failures.length > 0 && <div><strong>Candidate failures</strong>{delta.candidate_failures.map((f, i) => <div key={i} className="failure">run #{f.run_id}{f.test_case_id != null ? ` (tc#${f.test_case_id})` : ""}: expected "{f.expected ?? "(none)"}", got "{f.actual ?? "(none)"}"</div>)}</div>}
          </div>
        )}
        {gateRes && (
          <div className={`gate ${gateRes.ok ? "pass" : "fail"}`}>
            <strong>{gateRes.ok ? "PASS" : "FAIL"}</strong>
            <span>tokens {fmt(gateRes.tokens.baseline.mean,1)} → {fmt(gateRes.tokens.candidate.mean,1)} · cost {fmt(gateRes.cost.baseline.mean,6)} → {fmt(gateRes.cost.candidate.mean,6)}</span>
            {gateRes.regressions.length > 0 && <ul>{gateRes.regressions.map((r, i) => <li key={i}>{r}</li>)}</ul>}
            {gateRes.candidate_failures.length > 0 && <div className="failure">Candidate failures: {gateRes.candidate_failures.map(f => `run #${f.run_id}: expected "${f.expected ?? "(none)"}", got "${f.actual ?? "(none)"}"`).join(" | ")}</div>}
          </div>
        )}
      </section>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
