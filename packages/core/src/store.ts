import Database from "better-sqlite3";
import { SCHEMA_SQL } from "./schema.js";

export interface PromptVersion {
  id: number;
  name: string;
  content: string;
  notes: string | null;
  created_at: string;
}

export interface TestCase {
  id: number;
  prompt_version_id: number | null;
  name: string;
  input: string;
  expected: string | null;
  created_at: string;
}

export interface Run {
  id: number;
  prompt_version_id: number;
  test_case_id: number | null;
  status: string;
  output: string | null;
  tokens_in: number;
  tokens_out: number;
  cost: number;
  latency_ms: number;
  model: string | null;
  settings: string | null;
  created_at: string;
}

export interface Result {
  id: number;
  run_id: number;
  passed: number;
  score: number | null;
  detail: string | null;
  created_at: string;
}

export interface NewPromptVersion { name: string; content: string; notes?: string | null; }
export interface NewTestCase { prompt_version_id?: number | null; name: string; input: string; expected?: string | null; }
export interface NewRun {
  prompt_version_id: number;
  test_case_id?: number | null;
  status?: string;
  output?: string | null;
  tokens_in?: number;
  tokens_out?: number;
  cost?: number;
  latency_ms?: number;
  model?: string | null;
  settings?: string | null;
}
export interface NewResult { run_id: number; passed: boolean | number; score?: number | null; detail?: string | null; }

export class Store {
  private db: Database.Database;

  constructor(path = ":memory:") {
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(SCHEMA_SQL);
  }

  close(): void { this.db.close(); }

  addPromptVersion(v: NewPromptVersion): PromptVersion {
    const info = this.db.prepare(
      "INSERT INTO prompt_versions (name, content, notes) VALUES (?, ?, ?)"
    ).run(v.name, v.content, v.notes ?? null);
    return this.getPromptVersion(Number(info.lastInsertRowid))!;
  }

  getPromptVersion(id: number): PromptVersion | undefined {
    return this.db.prepare("SELECT * FROM prompt_versions WHERE id = ?").get(id) as PromptVersion | undefined;
  }

  listPromptVersions(): PromptVersion[] {
    return this.db.prepare("SELECT * FROM prompt_versions ORDER BY id DESC").all() as PromptVersion[];
  }

  addTestCase(tc: NewTestCase): TestCase {
    const info = this.db.prepare(
      "INSERT INTO test_cases (prompt_version_id, name, input, expected) VALUES (?, ?, ?, ?)"
    ).run(tc.prompt_version_id ?? null, tc.name, tc.input, tc.expected ?? null);
    return this.getTestCase(Number(info.lastInsertRowid))!;
  }

  getTestCase(id: number): TestCase | undefined {
    return this.db.prepare("SELECT * FROM test_cases WHERE id = ?").get(id) as TestCase | undefined;
  }

  listTestCases(promptVersionId?: number): TestCase[] {
    if (promptVersionId == null) {
      return this.db.prepare("SELECT * FROM test_cases ORDER BY id ASC").all() as TestCase[];
    }
    return this.db.prepare("SELECT * FROM test_cases WHERE prompt_version_id = ? ORDER BY id ASC").all(promptVersionId) as TestCase[];
  }

  addRun(r: NewRun): Run {
    const info = this.db.prepare(`
      INSERT INTO runs (prompt_version_id, test_case_id, status, output, tokens_in, tokens_out, cost, latency_ms, model, settings)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      r.prompt_version_id, r.test_case_id ?? null, r.status ?? "completed", r.output ?? null,
      r.tokens_in ?? 0, r.tokens_out ?? 0, r.cost ?? 0, r.latency_ms ?? 0, r.model ?? null, r.settings ?? null
    );
    return this.getRun(Number(info.lastInsertRowid))!;
  }

  getRun(id: number): Run | undefined {
    return this.db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as Run | undefined;
  }

  listRuns(filter?: { prompt_version_id?: number; test_case_id?: number }): Run[] {
    if (filter?.prompt_version_id != null && filter?.test_case_id != null) {
      return this.db.prepare("SELECT * FROM runs WHERE prompt_version_id = ? AND test_case_id = ? ORDER BY id ASC")
        .all(filter.prompt_version_id, filter.test_case_id) as Run[];
    }
    if (filter?.prompt_version_id != null) {
      return this.db.prepare("SELECT * FROM runs WHERE prompt_version_id = ? ORDER BY id ASC")
        .all(filter.prompt_version_id) as Run[];
    }
    if (filter?.test_case_id != null) {
      return this.db.prepare("SELECT * FROM runs WHERE test_case_id = ? ORDER BY id ASC")
        .all(filter.test_case_id) as Run[];
    }
    return this.db.prepare("SELECT * FROM runs ORDER BY id ASC").all() as Run[];
  }

  addResult(r: NewResult): Result {
    const info = this.db.prepare(
      "INSERT INTO results (run_id, passed, score, detail) VALUES (?, ?, ?, ?)"
    ).run(r.run_id, r.passed ? 1 : 0, r.score ?? null, r.detail ?? null);
    return this.getResult(Number(info.lastInsertRowid))!;
  }

  getResult(id: number): Result | undefined {
    return this.db.prepare("SELECT * FROM results WHERE id = ?").get(id) as Result | undefined;
  }

  listResultsForRun(runId: number): Result[] {
    return this.db.prepare("SELECT * FROM results WHERE run_id = ? ORDER BY id ASC").all(runId) as Result[];
  }

  getCacheEntry(key: string): { output: string; tokens_in: number; tokens_out: number; latency_ms: number; model: string } | undefined {
    const row = this.db.prepare("SELECT output, tokens_in, tokens_out, latency_ms, model FROM replay_cache WHERE key = ?").get(key) as any;
    if (!row) return undefined;
    return { output: row.output, tokens_in: row.tokens_in, tokens_out: row.tokens_out, latency_ms: row.latency_ms, model: row.model };
  }

  setCacheEntry(key: string, v: { output: string; tokens_in: number; tokens_out: number; latency_ms: number; model: string }): void {
    this.db.prepare("INSERT OR REPLACE INTO replay_cache (key, output, tokens_in, tokens_out, latency_ms, model) VALUES (?, ?, ?, ?, ?, ?)")
      .run(key, v.output, v.tokens_in, v.tokens_out, v.latency_ms, v.model);
  }

  deleteCacheEntry(key: string): boolean {
    const info = this.db.prepare("DELETE FROM replay_cache WHERE key = ?").run(key);
    return info.changes > 0;
  }

  listCacheKeys(): string[] {
    return (this.db.prepare("SELECT key FROM replay_cache").all() as Array<{ key: string }>).map(r => r.key);
  }

  deletePromptVersion(id: number): boolean {
    const info = this.db.prepare("DELETE FROM prompt_versions WHERE id = ?").run(id);
    return info.changes > 0;
  }
}
