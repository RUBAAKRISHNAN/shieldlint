/** Reads the `shieldlint.*` settings and turns them into options for @shieldlint/core. */
import * as vscode from "vscode";
import { listRules, type RuleConfig, type ScanOptions } from "@shieldlint/core";

export const SECTION = "shieldlint";

/** Settings can be different per workspace folder, so they are always read for one file. */
export function scanOptionsFor(uri: vscode.Uri): ScanOptions {
  const config = vscode.workspace.getConfiguration(SECTION, uri);
  const rules: RuleConfig = {};
  for (const { id } of listRules()) {
    // settings.json is typed by hand: anything we don't know falls back to the rule's default.
    const value = config.get<unknown>(`rules.${id}`);
    if (value === "off") rules[id] = false;
    else if (value === "error" || value === "warning" || value === "info") rules[id] = value;
  }
  const extra = config.get<unknown>("extraAuthRoutes");
  return {
    filename: uri.path,
    rules,
    extraAuthRoutes: Array.isArray(extra)
      ? extra.filter((r): r is string => typeof r === "string")
      : [],
  };
}

export function fixAllOnSave(uri: vscode.Uri): boolean {
  return vscode.workspace.getConfiguration(SECTION, uri).get<unknown>("fixAllOnSave") === true;
}
