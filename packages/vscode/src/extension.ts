import * as vscode from "vscode";

const DB_ENV = "PROMPT_REPLAY_DB";

function dbPath(): string {
  const cfg = vscode.workspace.getConfiguration("promptReplay");
  const configured = cfg.get<string>("dbPath");
  if (configured) return configured;
  if (process.env[DB_ENV]) return process.env[DB_ENV]!;
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (folder) return require("node:path").join(folder, "prompt-replay.db");
  return "prompt-replay.db";
}

async function loadCore() {
  return await import("prompt-replay-core");
}

async function pickVersion(store: any, prompt: string): Promise<number | undefined> {
  const versions = store.listPromptVersions();
  if (versions.length === 0) {
    vscode.window.showWarningMessage("PromptReplay: no prompt versions yet. Add one via the CLI or web UI first.");
    return undefined;
  }
  const items = versions.map((v: any) => ({ label: `#${v.id} ${v.name}`, description: v.notes ?? undefined, id: v.id }));
  const pick = await vscode.window.showQuickPick(items, { placeHolder: prompt }) as { id: number } | undefined;
  return pick?.id;
}

async function cmdReplay(context: vscode.ExtensionContext) {
  const core = await loadCore();
  const store = new core.Store(dbPath());
  try {
    const id = await pickVersion(store, "Select prompt version to replay");
    if (id == null) return;
    const version = store.getPromptVersion(id);
    if (!version) return;
    const settings = { model: "fake-model" };
    const outcomes = await core.replayVersion(store, id, { adapter: new core.FakeAdapter(), settings });
    vscode.window.showInformationMessage(`PromptReplay: replayed #${id} (${version.name}) — ${outcomes.length} run(s) recorded.`);
  } finally { store.close(); }
}

async function cmdDiff() {
  const core = await loadCore();
  const store = new core.Store(dbPath());
  try {
    const baseline = await pickVersion(store, "Baseline version");
    if (baseline == null) return;
    const candidate = await pickVersion(store, "Candidate version");
    if (candidate == null) return;
    const d = core.compareVersions(store, baseline, candidate);
    const lines = [
      `Baseline #${baseline} vs candidate #${candidate}`,
      `tokens: ${d.tokens_delta >= 0 ? "+" : ""}${d.tokens_delta}`,
      `cost: ${d.cost_delta >= 0 ? "+" : ""}${d.cost_delta.toFixed(6)}`,
      `latency: ${d.latency_delta_ms >= 0 ? "+" : ""}${d.latency_delta_ms}ms`,
      `pass rate: ${d.pass_rate_delta == null ? "n/a" : (d.pass_rate_delta >= 0 ? "+" : "") + (d.pass_rate_delta * 100).toFixed(1) + "%"}`
    ];
    const doc = await vscode.workspace.openTextDocument({ content: lines.join("\n"), language: "markdown" });
    await vscode.window.showTextDocument(doc, { preview: true });
  } finally { store.close(); }
}

async function cmdGate(statusBar: vscode.StatusBarItem) {
  const core = await loadCore();
  const store = new core.Store(dbPath());
  try {
    const baseline = await pickVersion(store, "Baseline version");
    if (baseline == null) return;
    const candidate = await pickVersion(store, "Candidate version");
    if (candidate == null) return;
    const result = core.gate(store, baseline, candidate);
    updateStatusBar(statusBar, result);
    const msg = result.ok
      ? `PromptReplay gate: PASS (#${baseline} -> #${candidate})`
      : `PromptReplay gate: FAIL — ${result.regressions.join("; ")}`;
    if (result.ok) vscode.window.showInformationMessage(msg);
    else vscode.window.showWarningMessage(msg);
  } finally { store.close(); }
}

function updateStatusBar(statusBar: vscode.StatusBarItem, result: any) {
  if (result.ok) {
    statusBar.text = "$(check) PromptReplay: PASS";
    statusBar.backgroundColor = undefined;
    statusBar.tooltip = `Baseline #${result.baseline_version_id} -> candidate #${result.candidate_version_id}`;
  } else {
    statusBar.text = "$(error) PromptReplay: FAIL";
    statusBar.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    statusBar.tooltip = result.regressions.join("\n");
  }
  statusBar.show();
}

export function activate(context: vscode.ExtensionContext) {
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "prompt-replay.gate";
  statusBar.text = "$(pulse) PromptReplay";
  statusBar.tooltip = "Click to run the regression gate";
  statusBar.show();
  context.subscriptions.push(statusBar);

  context.subscriptions.push(
    vscode.commands.registerCommand("prompt-replay.replay", () => cmdReplay(context)),
    vscode.commands.registerCommand("prompt-replay.diff", () => cmdDiff()),
    vscode.commands.registerCommand("prompt-replay.gate", () => cmdGate(statusBar))
  );
}

export function deactivate() {}
