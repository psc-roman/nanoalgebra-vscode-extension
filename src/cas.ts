import * as nano from "../vendor/nanoalgebra/src/index.ts";

export type DomainMode = "real" | "complex";

export interface EvalResult {
  exact: string;
  numeric?: string;
  elapsedMs: number;
  error?: string;
}

export function evaluateExpression(
  expr: string,
  domain: DomainMode = "real",
  env: Record<string, string> = {}
): EvalResult {
  const start = performance.now();
  try {
    const trimmed = expr.trim();
    if (!trimmed) {
      return { exact: "", elapsedMs: 0 };
    }

    const substituted = applyEnvironment(trimmed, env);
    const options: Record<string, unknown> = {
      complex: domain === "complex",
    };

    const simplified = (nano as any).simplify(substituted, options);
    const exact =
      typeof (nano as any).printNode === "function"
        ? (nano as any).printNode(simplified)
        : String(simplified);

    let numeric: string | undefined;
    try {
      const approx = (nano as any).simplify(substituted, {
        ...options,
        numeric: true,
        exact: false,
      });
      const approxStr =
        typeof (nano as any).printNode === "function"
          ? (nano as any).printNode(approx)
          : String(approx);
      if (approxStr && approxStr !== exact && approxStr !== "undefined") {
        numeric = approxStr;
      }
    } catch {
      // Numeric fallback is optional
    }

    const elapsedMs = Number((performance.now() - start).toFixed(2));
    return { exact, numeric, elapsedMs };
  } catch (err) {
    const elapsedMs = Number((performance.now() - start).toFixed(2));
    return {
      exact: "error",
      elapsedMs,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function parseDefinition(
  line: string
): { kind: "fn"; name: string; param: string; body: string } | { kind: "var"; name: string; body: string } | null {
  const fnMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\)\s*=(?!=)\s*(.+)$/);
  if (fnMatch) {
    return {
      kind: "fn",
      name: fnMatch[1],
      param: fnMatch[2],
      body: fnMatch[3].trim(),
    };
  }

  const varMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\s*=(?!=)\s*(.+)$/);
  if (varMatch) {
    return {
      kind: "var",
      name: varMatch[1],
      body: varMatch[2].trim(),
    };
  }

  return null;
}

function applyEnvironment(expr: string, env: Record<string, string>): string {
  let out = expr;

  for (const [key, value] of Object.entries(env)) {
    const fnHeader = key.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\(([a-zA-Z_][a-zA-Z0-9_]*)\)$/);
    if (fnHeader) {
      const [, fnName, paramName] = fnHeader;
      const callRegex = new RegExp(`\\b${fnName}\\(([^()]+)\\)`, "g");
      out = out.replace(callRegex, (_match, arg) => {
        const bodyWithArg = value.replace(
          new RegExp(`\\b${paramName}\\b`, "g"),
          `(${arg})`
        );
        return `(${bodyWithArg})`;
      });
    }
  }

  for (const [key, value] of Object.entries(env)) {
    if (!key.includes("(")) {
      const varRegex = new RegExp(`\\b${key}\\b`, "g");
      out = out.replace(varRegex, `(${value})`);
    }
  }

  return out;
}
