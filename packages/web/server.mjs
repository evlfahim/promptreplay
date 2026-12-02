#!/usr/bin/env node
// Local API + static server for the PromptReplay dashboard.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { Store, replayVersion, compareVersions, gate, FakeAdapter } from "prompt-replay-core";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const DIST = join(__dirname, "dist");
const PORT = Number(process.env.PORT ?? 8787);
const DB = process.env.PROMPT_REPLAY_DB ?? join(__dirname, "..", "..", "prompt-replay.db");

const store = new Store(DB);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

function send(res, status, body, type = "application/json") {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": type, "access-control-allow-origin": "*" });
  res.end(data);
}

async function readBody(req) {
  let s = "";
  for await (const chunk of req) s += chunk;
  try { return s ? JSON.parse(s) : {}; } catch { return {}; }
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const p = url.pathname;

    if (p === "/api/versions" && req.method === "GET") {
      const versions = store.listPromptVersions();
      const out = versions.map(v => ({
        ...v,
        test_cases: store.listTestCases(v.id).length,
        runs: store.listRuns({ prompt_version_id: v.id }).length
      }));
      return send(res, 200, out);
    }
    if (p === "/api/test-cases" && req.method === "GET") {
      const v = url.searchParams.get("version");
      return send(res, 200, store.listTestCases(v ? Number(v) : undefined));
    }
    if (p === "/api/runs" && req.method === "GET") {
      const v = url.searchParams.get("version");
      return send(res, 200, store.listRuns(v ? { prompt_version_id: Number(v) } : undefined));
    }
    if (p === "/api/replay" && req.method === "POST") {
      const body = await readBody(req);
      const versionId = Number(body.versionId);
      if (!Number.isFinite(versionId) || versionId <= 0) return send(res, 400, { error: "versionId required" });
      try {
        const outcomes = await replayVersion(store, versionId, { adapter: new FakeAdapter(), settings: { model: "fake-model" } });
        return send(res, 200, outcomes.map(o => ({ run: o.run, cached: o.cached })));
      } catch (err) {
        const msg = err?.message ?? String(err);
        if (/not found/.test(msg)) return send(res, 404, { error: msg });
        return send(res, 400, { error: msg });
      }
    }
    if (p === "/api/diff" && req.method === "GET") {
      const b = Number(url.searchParams.get("baseline"));
      const c = Number(url.searchParams.get("candidate"));
      if (!Number.isFinite(b) || !Number.isFinite(c) || b <= 0 || c <= 0) return send(res, 400, { error: "baseline and candidate required" });
      try {
        return send(res, 200, compareVersions(store, b, c));
      } catch (err) {
        const msg = err?.message ?? String(err);
        if (/not found/.test(msg)) return send(res, 404, { error: msg });
        return send(res, 400, { error: msg });
      }
    }
    if (p === "/api/gate" && req.method === "GET") {
      const b = Number(url.searchParams.get("baseline"));
      const c = Number(url.searchParams.get("candidate"));
      if (!b || !c) return send(res, 400, { error: "baseline and candidate required" });
      try {
        return send(res, 200, gate(store, b, c));
      } catch (err) {
        return send(res, 404, { error: err.message });
      }
    }
    if (p === "/api/health") return send(res, 200, { ok: true, db: DB });

    // static
    let file = p === "/" ? "/index.html" : p;
    file = normalize(file).replace(/^(\.\.[/\\])+/, "");
    let full = join(DIST, file);
    try {
      const st = await stat(full);
      if (st.isDirectory()) full = join(full, "index.html");
      const data = await readFile(full);
      return send(res, 200, data, MIME[extname(full)] ?? "application/octet-stream");
    } catch {
      // SPA fallback
      const data = await readFile(join(DIST, "index.html"));
      return send(res, 200, data, "text/html");
    }
  } catch (err) {
    return send(res, 500, { error: String(err?.message ?? err) });
  }
});

server.listen(PORT, () => {
  console.log(`PromptReplay dashboard: http://localhost:${PORT}`);
  console.log(`DB: ${DB}`);
});
