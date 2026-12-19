import type { Finding, Fix, Severity } from "@shieldlint/core";
import { useId } from "react";
import { Link } from "react-router";
import { previewFix } from "../fixPreview.js";
import { Markdown, splitExplanation } from "./Markdown.js";

export const SEVERITY: Record<Severity, { label: string; color: string }> = {
  error: { label: "Error", color: "text-error" },
  warning: { label: "Warning", color: "text-warning" },
  info: { label: "Info", color: "text-info" },
};

interface Props {
  findings: Finding[];
  /** Null for a saved report without its code. */
  code: string | null;
  /** Index of the open finding. */
  open: number | null;
  onOpen: (index: number | null) => void;
  /** All findings, when the list was cut off. */
  total: number;
  /** Puts a fix in the editor. Left out where the code can't be changed. */
  onApply?: ((fix: Fix) => void) | undefined;
}

export function FindingsList({ findings, code, open, onOpen, total, onApply }: Props) {
  const id = useId();
  const lines = code?.split(/\r?\n/);
  return (
    <>
      <ol className="divide-line divide-y">
        {findings.map((f, i) => {
          const { label, color } = SEVERITY[f.severity];
          const isOpen = open === i;
          return (
            <li key={i}>
              <h3>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`${id}-${i}`}
                  onClick={() => onOpen(isOpen ? null : i)}
                  className={`hover:bg-active block w-full px-3 py-3 text-left ${isOpen ? "bg-active" : ""}`}
                >
                  <span className="flex gap-x-3 text-sm">
                    <span className={`font-semibold ${color}`}>{label}</span>
                    <span className="text-muted">{f.ruleId}</span>
                    <span className="text-muted ml-auto">line {f.range.start.line + 1}</span>
                  </span>
                  <span className="mt-0.5 block wrap-anywhere">{f.message}</span>
                </button>
              </h3>
              {isOpen && (
                <div id={`${id}-${i}`} className="space-y-4 px-3 pt-1 pb-6 text-[0.9375rem]">
                  <FindingDetails
                    finding={f}
                    code={code}
                    line={lines?.[f.range.start.line]?.trim()}
                    onApply={onApply}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {total > findings.length && (
        <p className="text-muted px-3 py-3 text-sm">
          Showing the first {findings.length} of {total} findings.
        </p>
      )}
    </>
  );
}

function FindingDetails({
  finding: f,
  code,
  line,
  onApply,
}: {
  finding: Finding;
  code: string | null;
  line: string | undefined;
  onApply: Props["onApply"];
}) {
  const fixes = f.fix ? [{ ...f.fix, label: null }] : (f.choices ?? []);
  return (
    <>
      {line && (
        <pre className="code-block" tabIndex={0} aria-label={`Line ${f.range.start.line + 1}`}>
          {line}
        </pre>
      )}
      <Markdown>{splitExplanation(f.explanation).body}</Markdown>
      {fixes.length > 0 && code !== null && (
        <section className="space-y-4">
          <h4 className="mb-0 font-semibold">Fix for your code</h4>
          {fixes.length > 1 && <p className="text-sm">Choose the database your project uses.</p>}
          {fixes.map((fix) => (
            <div key={fix.title}>
              <p className="text-muted mb-2 text-sm">{fix.title}</p>
              <div className="code-block space-y-3" tabIndex={0}>
                {previewFix(code, fix.edits).map((c) => (
                  <div key={c.line}>
                    <p className="text-muted">Line {c.line}</p>
                    {c.removed.map((l, i) => (
                      <pre key={`-${i}`} className="text-error">
                        <del className="no-underline">- {l}</del>
                      </pre>
                    ))}
                    {c.added.map((l, i) => (
                      <pre key={`+${i}`} className="text-accent">
                        <ins className="no-underline">+ {l}</ins>
                      </pre>
                    ))}
                  </div>
                ))}
              </div>
              {onApply && (
                <button type="button" className="btn mt-3" onClick={() => onApply(fix)}>
                  {fix.label ? `Apply for ${fix.label}` : "Apply fix"}
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {f.suggestion && (
        <section>
          <h4 className="mb-2 font-semibold">Suggested fix</h4>
          <pre className="code-block" tabIndex={0}>
            {f.suggestion}
          </pre>
        </section>
      )}
      <p>
        <Link to={`/rules/${f.ruleId}`} className="link">
          Read about rule {f.ruleId}
        </Link>
      </p>
    </>
  );
}
