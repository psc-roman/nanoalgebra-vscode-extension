import * as vscode from "vscode";
import { DomainMode, evaluateExpression } from "./cas";
import {
  NanoLabNotebookController,
  NanoLabNotebookSerializer,
} from "./notebook";

let currentDomain: DomainMode = "real";
let statusBarItem: vscode.StatusBarItem;

export function activate(context: vscode.ExtensionContext): void {
  const config = vscode.workspace.getConfiguration("nanolab");
  currentDomain = (config.get<string>("domain") as DomainMode) || "real";

  statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100
  );
  statusBarItem.command = "nanolab.toggleDomain";
  updateStatusBar();
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);

  context.subscriptions.push(
    vscode.workspace.registerNotebookSerializer(
      "nanolab-notebook",
      new NanoLabNotebookSerializer()
    ),
    new NanoLabNotebookController(() => currentDomain)
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("nanolab.toggleDomain", () => {
      currentDomain = currentDomain === "real" ? "complex" : "real";
      updateStatusBar();
      vscode.window.setStatusBarMessage(
        `NanoLab domain switched to ${currentDomain === "real" ? "ℝ Real" : "ℂ Complex"}`,
        2500
      );
    }),

    vscode.commands.registerCommand("nanolab.evaluateSelection", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.selection.isEmpty) return;

      const expr = editor.document.getText(editor.selection);
      const res = evaluateExpression(expr, currentDomain);

      if (res.error) {
        vscode.window.showErrorMessage(`NanoLab Error: ${res.error}`);
        return;
      }

      const display = res.numeric
        ? `${res.exact}  (≈ ${res.numeric})`
        : res.exact;

      const choice = await vscode.window.showInformationMessage(
        `λ ${expr.trim()}  →  ${display}   [${res.elapsedMs} ms]`,
        "Replace Selection",
        "Append = Result",
        "Copy"
      );

      if (choice === "Replace Selection") {
        await editor.edit((b) => b.replace(editor.selection, res.exact));
      } else if (choice === "Append = Result") {
        await editor.edit((b) =>
          b.replace(editor.selection, `${expr} = ${res.exact}`)
        );
      } else if (choice === "Copy") {
        await vscode.env.clipboard.writeText(res.exact);
      }
    }),

    vscode.commands.registerCommand("nanolab.replaceWithSimplified", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.selection.isEmpty) return;

      const expr = editor.document.getText(editor.selection);
      const res = evaluateExpression(expr, currentDomain);
      if (res.error) {
        vscode.window.showErrorMessage(`NanoLab Error: ${res.error}`);
        return;
      }
      await editor.edit((b) => b.replace(editor.selection, res.exact));
    }),

    vscode.commands.registerCommand("nanolab.differentiateSelection", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.selection.isEmpty) return;

      const expr = editor.document.getText(editor.selection);
      const res = evaluateExpression(`diff(${expr}, x)`, currentDomain);
      if (res.error) {
        vscode.window.showErrorMessage(`NanoLab Error: ${res.error}`);
        return;
      }
      await editor.edit((b) => b.replace(editor.selection, res.exact));
    }),

    vscode.commands.registerCommand("nanolab.newNotebook", async () => {
      const data = await new NanoLabNotebookSerializer().deserializeNotebook(
        new Uint8Array(),
        new vscode.CancellationTokenSource().token
      );
      const doc = await vscode.workspace.openNotebookDocument(
        "nanolab-notebook",
        data
      );
      await vscode.window.showNotebookDocument(doc);
    })
  );

  context.subscriptions.push(
    vscode.languages.registerInlayHintsProvider(
      ["typescript", "javascript", "markdown", "latex", "python", "plaintext"],
      {
        provideInlayHints(document, range) {
          const enabled = vscode.workspace
            .getConfiguration("nanolab")
            .get<boolean>("enableInlineHints", true);
          if (!enabled) return [];

          const hints: vscode.InlayHint[] = [];
          const arrowRegex = /(?:\/\/|#)\s*(.+?)\s*=>\s*$/;

          for (let line = range.start.line; line <= range.end.line; line++) {
            const text = document.lineAt(line).text;
            const match = text.match(arrowRegex);
            if (!match) continue;

            const expr = match[1];
            const res = evaluateExpression(expr, currentDomain);
            if (res.error || !res.exact) continue;

            const label = res.numeric
              ? ` ${res.exact} (≈ ${res.numeric})`
              : ` ${res.exact}`;
            const hint = new vscode.InlayHint(
              new vscode.Position(line, text.length),
              label,
              vscode.InlayHintKind.Parameter
            );
            hint.paddingLeft = true;
            hints.push(hint);
          }
          return hints;
        },
      }
    )
  );

  context.subscriptions.push(
    vscode.languages.registerHoverProvider("*", {
      provideHover(document, position) {
        const editor = vscode.window.activeTextEditor;
        if (!editor || editor.document !== document || editor.selection.isEmpty) {
          return null;
        }
        if (!editor.selection.contains(position)) return null;

        const expr = document.getText(editor.selection).trim();
        if (!expr || expr.length > 200) return null;

        const res = evaluateExpression(expr, currentDomain);
        if (res.error || !res.exact || res.exact === expr) return null;

        const domainLabel = currentDomain === "real" ? "ℝ Real" : "ℂ Complex";
        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**NanoLab CAS** *(${domainLabel} · ${res.elapsedMs} ms)*\n\n`);
        md.appendCodeblock(res.exact, "plaintext");
        if (res.numeric) {
          md.appendMarkdown(`Numeric: \`${res.numeric}\``);
        }
        return new vscode.Hover(md, editor.selection);
      },
    })
  );
}

function updateStatusBar(): void {
  if (currentDomain === "real") {
    statusBarItem.text = "$(symbol-operator) NanoLab: ℝ Real";
    statusBarItem.tooltip = "NanoLab CAS Domain: Real (click to switch to Complex)";
  } else {
    statusBarItem.text = "$(symbol-operator) NanoLab: ℂ Complex";
    statusBarItem.tooltip = "NanoLab CAS Domain: Complex (click to switch to Real)";
  }
}

export function deactivate(): void {}
