import * as vscode from "vscode";
import { DomainMode, evaluateExpression, parseDefinition } from "./cas";

interface RawNanoLabCell {
  kind: "code" | "markdown";
  source: string;
}

interface RawNanoLabFile {
  version: 1;
  cells: RawNanoLabCell[];
}

export class NanoLabNotebookSerializer implements vscode.NotebookSerializer {
  async deserializeNotebook(
    content: Uint8Array,
    _token: vscode.CancellationToken
  ): Promise<vscode.NotebookData> {
    const text = new TextDecoder().decode(content);
    let raw: RawNanoLabFile;

    if (!text.trim()) {
      raw = {
        version: 1,
        cells: [
          {
            kind: "markdown",
            source: "# NanoLab Reactive CAS Notebook\nRun cells with `Shift+Enter`. Definitions flow top-to-bottom.",
          },
          { kind: "code", source: "k = 2.25" },
          { kind: "code", source: "f(x) = 2x" },
          { kind: "code", source: "f(k)" },
          { kind: "code", source: "diff(x^x, x)" },
        ],
      };
    } else {
      raw = JSON.parse(text) as RawNanoLabFile;
    }

    const cells = raw.cells.map(
      (c) =>
        new vscode.NotebookCellData(
          c.kind === "markdown"
            ? vscode.NotebookCellKind.Markup
            : vscode.NotebookCellKind.Code,
          c.source,
          c.kind === "markdown" ? "markdown" : "plaintext"
        )
    );

    return new vscode.NotebookData(cells);
  }

  async serializeNotebook(
    data: vscode.NotebookData,
    _token: vscode.CancellationToken
  ): Promise<Uint8Array> {
    const raw: RawNanoLabFile = {
      version: 1,
      cells: data.cells.map((c) => ({
        kind:
          c.kind === vscode.NotebookCellKind.Markup ? "markdown" : "code",
        source: c.value,
      })),
    };
    return new TextEncoder().encode(JSON.stringify(raw, null, 2));
  }
}

export class NanoLabNotebookController {
  readonly controllerId = "nanolab-cas-controller";
  readonly notebookType = "nanolab-notebook";
  readonly label = "NanoLab CAS (nanoalgebra)";
  readonly supportedLanguages = ["plaintext"];

  private readonly controller: vscode.NotebookController;
  private executionOrder = 0;

  constructor(private readonly getDomain: () => DomainMode) {
    this.controller = vscode.notebooks.createNotebookController(
      this.controllerId,
      this.notebookType,
      this.label
    );
    this.controller.supportedLanguages = this.supportedLanguages;
    this.controller.supportsExecutionOrder = true;
    this.controller.executeHandler = this.execute.bind(this);
  }

  dispose(): void {
    this.controller.dispose();
  }

  private async execute(
    cells: vscode.NotebookCell[],
    notebook: vscode.Notebook
  ): Promise<void> {
    if (cells.length === 0) return;

    const startIdx = Math.min(...cells.map((c) => c.index));
    const allCodeCells = notebook
      .getCells()
      .filter((c) => c.kind === vscode.NotebookCellKind.Code);

    const env: Record<string, string> = {};
    for (const cell of allCodeCells) {
      if (cell.index >= startIdx) break;
      this.ingestCellDefinitions(cell.document.getText(), env);
    }

    for (const cell of allCodeCells) {
      if (cell.index < startIdx) continue;
      await this.executeSingleCell(cell, env);
    }
  }

  private ingestCellDefinitions(text: string, env: Record<string, string>): void {
    const domain = this.getDomain();
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("//") || line.startsWith("#")) continue;
      const def = parseDefinition(line);
      if (def?.kind === "fn") {
        const res = evaluateExpression(def.body, domain, env);
        env[`${def.name}(${def.param})`] = res.error ? def.body : res.exact;
      } else if (def?.kind === "var") {
        const res = evaluateExpression(def.body, domain, env);
        env[def.name] = res.error ? def.body : res.exact;
      }
    }
  }

  private async executeSingleCell(
    cell: vscode.NotebookCell,
    env: Record<string, string>
  ): Promise<void> {
    const execution = this.controller.createNotebookCellExecution(cell);
    execution.executionOrder = ++this.executionOrder;
    execution.start(Date.now());

    const domain = this.getDomain();
    const lines = cell.document
      .getText()
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//") && !l.startsWith("#"));

    const renderedLines: string[] = [];

    for (const line of lines) {
      const def = parseDefinition(line);
      if (def?.kind === "fn") {
        const res = evaluateExpression(def.body, domain, env);
        env[`${def.name}(${def.param})`] = res.error ? def.body : res.exact;
        renderedLines.push(
          `fn ${def.name}(${def.param}) = ${res.exact}   (${res.elapsedMs} ms)`
        );
      } else if (def?.kind === "var") {
        const res = evaluateExpression(def.body, domain, env);
        env[def.name] = res.error ? def.body : res.exact;
        const approx = res.numeric ? ` ≈ ${res.numeric}` : "";
        renderedLines.push(
          `${def.name} = ${res.exact}${approx}   (${res.elapsedMs} ms)`
        );
      } else {
        const res = evaluateExpression(line, domain, env);
        if (res.error) {
          renderedLines.push(`Error: ${res.error}`);
        } else {
          const approx = res.numeric ? ` ≈ ${res.numeric}` : "";
          renderedLines.push(`${res.exact}${approx}   (${res.elapsedMs} ms)`);
        }
      }
    }

    const domainBadge = domain === "real" ? "ℝ Real" : "ℂ Complex";
    const outputText =
      renderedLines.length > 0
        ? `[${domainBadge}]\n${renderedLines.join("\n")}`
        : "";

    await execution.replaceOutput([
      new vscode.NotebookCellOutput([
        vscode.NotebookCellOutputItem.text(outputText, "text/plain"),
      ]),
    ]);
    execution.end(true, Date.now());
  }
}
