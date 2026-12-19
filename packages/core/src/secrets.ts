/** Finding and hiding the secret values that SL003 reports, for anything that stores findings. */
import { allowDuplicateDeclarations, ScanContext } from "./context.js";
import { parseCode } from "./parser.js";
import { KEY_PATTERNS, sl003, stringValue } from "./rules/sl003-hardcoded-secrets.js";

/**
 * Every hard-coded secret value in the code. Suppression comments are ignored on purpose:
 * `shieldlint-disable SL003` hides a warning, it doesn't make the value less secret.
 */
export function findSecretValues(code: string, filename?: string): string[] {
  const parsed = parseCode(code, filename);
  if (!parsed) return [];
  const values = new Set<string>();
  try {
    const ctx = allowDuplicateDeclarations(() => new ScanContext(code, parsed, { filename }));
    for (const { node } of sl003.check(ctx)) {
      // Messages can quote the value or the source text, which differ when it has escapes.
      const value = stringValue(node) ?? "";
      values.add(value).add(ctx.text(node).slice(1, -1));
      // A key inside a longer string ("Bearer sk_live_...") is a secret on its own too.
      for (const { re } of KEY_PATTERNS) values.add(re.exec(value)?.[0] ?? "");
    }
  } catch {
    return [];
  }
  values.delete("");
  // Longest first, so a secret that contains another one is replaced as a whole.
  return [...values].sort((a, b) => b.length - a.length);
}

/** "abcd1234efgh" -> "abcd****". Short secrets are hidden completely: 4 letters would be half. */
export function maskSecret(secret: string): string {
  return secret.length < 8 ? "****" : `${secret.slice(0, 4)}****`;
}

export function maskSecrets(text: string, secrets: readonly string[]): string {
  return secrets.reduce((out, s) => out.split(s).join(maskSecret(s)), text);
}
