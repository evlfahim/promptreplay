import * as vscode from "vscode";

export async function activate(context: vscode.ExtensionContext) {
  const { smoke } = await import("prompt-replay-core");
  const disposable = vscode.commands.registerCommand("prompt-replay.replay", () => {
    const r = smoke();
    vscode.window.showInformationMessage(`PromptReplay: ${r.message}`);
  });
  context.subscriptions.push(disposable);
}

export function deactivate() {}
