import { parse, type ParserPlugin } from "@babel/parser";
import type { File } from "@babel/types";

export interface ParseResult {
  ast: File;
  /** Syntax errors Babel recovered from (half-typed code). Informational only. */
  errors: string[];
  /** True when we had to patch the source (close brackets / cut the tail) to get an AST. */
  recovered: boolean;
}

/** Pick Babel plugins from the file extension. `.ts` must not get `jsx` (it breaks `<T>x` casts). */
export function pluginsFor(filename?: string): ParserPlugin[] {
  const ext = filename?.toLowerCase().match(/\.[cm]?[jt]sx?$/)?.[0] ?? "";
  if (/^\.[cm]?ts$/.test(ext)) return ["typescript"];
  if (ext === ".tsx") return ["typescript", "jsx"];
  if (/^\.[cm]?jsx?$/.test(ext)) return ["jsx"];
  // Unknown (e.g. code pasted in the web app): TypeScript is a superset of almost all JS.
  return ["typescript", "jsx"];
}

function tryParse(code: string, plugins: ParserPlugin[]): ParseResult | null {
  try {
    const ast = parse(code, {
      sourceType: "unambiguous",
      // Keep going after recoverable errors (e.g. duplicate declarations, a stray token)
      // and record them in ast.errors instead of throwing.
      errorRecovery: true,
      // Snippets pasted into the web app are often fragments, so be permissive.
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
      allowImportExportEverywhere: true,
      allowUndeclaredExports: true,
      // Don't attach comments to nodes (we only need the flat `ast.comments` list for
      // suppression comments); this saves time on every keystroke-triggered scan.
      attachComment: false,
      plugins,
    });
    const errors = (ast.errors ?? []).map((e) => String(e.message ?? e));
    return { ast, errors, recovered: false };
  } catch {
    return null;
  }
}

/**
 * Parse source code, never throwing.
 *
 * Babel's `errorRecovery` handles many mistakes, but some (most often an unclosed
 * `{` or `(` while the user is mid-typing) are still fatal. For those we try two
 * cheap repairs that keep every line/column of the surviving code unchanged:
 *   1. append the missing closing brackets at the end of the file;
 *   2. blank out everything from the error line onwards, then close brackets.
 * If nothing works we return null, and the caller reports no findings.
 */
export function parseCode(code: string, filename?: string): ParseResult | null {
  const plugins = pluginsFor(filename);
  const direct = tryParse(code, plugins);
  if (direct) return direct;

  const closed = tryParse(code + closingBrackets(code), plugins);
  if (closed) return { ...closed, recovered: true };

  const errorLine = fatalErrorLine(code, plugins);
  if (errorLine !== null) {
    // Walk back a few lines: the real mistake is often just above the reported line.
    for (let cut = errorLine; cut >= Math.max(0, errorLine - 3); cut--) {
      const head = truncateFromLine(code, cut);
      const patched = tryParse(head + closingBrackets(head), plugins);
      if (patched) return { ...patched, recovered: true };
    }
  }
  return null;
}

/** 0-based line of the error that made Babel give up, if it reported one. */
function fatalErrorLine(code: string, plugins: ParserPlugin[]): number | null {
  try {
    parse(code, { sourceType: "unambiguous", errorRecovery: true, plugins });
    return null;
  } catch (e) {
    const loc = (e as { loc?: { line?: number } }).loc;
    return typeof loc?.line === "number" ? loc.line - 1 : null;
  }
}

/** Replace every character from `line` onwards with spaces/newlines so positions stay valid. */
function truncateFromLine(code: string, line: number): string {
  const lines = code.split("\n");
  return lines.map((l, i) => (i < line ? l : l.replace(/[^\r]/g, " "))).join("\n");
}

/**
 * Compute the brackets needed to close everything left open, e.g. "{(" -> ")}".
 * A tiny scanner that skips strings, template literals and comments. It is a
 * heuristic (regex literals are not understood), which is fine for recovery.
 */
export function closingBrackets(code: string): string {
  const stack: string[] = [];
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  let i = 0;
  while (i < code.length) {
    const ch = code[i] as string;
    const next = code[i + 1];
    if (ch === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      i = end === -1 ? code.length : end;
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      i = end === -1 ? code.length : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      i++;
      while (i < code.length && code[i] !== ch) {
        if (code[i] === "\\") i++;
        else if (ch !== "`" && code[i] === "\n") break; // unterminated normal string
        i++;
      }
      i++;
      continue;
    }
    if (ch in pairs) stack.push(pairs[ch] as string);
    else if (ch === ")" || ch === "]" || ch === "}") {
      if (stack[stack.length - 1] === ch) stack.pop();
    }
    i++;
  }
  return stack.length ? "\n" + stack.reverse().join("") : "";
}
