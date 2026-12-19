import type { Fix } from "@shieldlint/core";
import { useRef, useState, type ChangeEvent } from "react";
import { MAX_CODE_BYTES } from "../api.js";
import { CodeEditor } from "../components/CodeEditor.js";
import { FindingsList } from "../components/FindingsList.js";
import { ScoreSummary } from "../components/ScoreSummary.js";
import { ShareReport } from "../components/ShareReport.js";
import { EXAMPLE } from "../example.js";
import { applyFix as withFix } from "../fixPreview.js";
import { useScan } from "../scanState.js";

const NOTHING: never[] = [];

export function HomePage() {
  const { code, filename, scanning, error, scanned, setCode, editCode, fail, scan, applyFix } =
    useScan();
  const fileInput = useRef<HTMLInputElement>(null);
  // Which finding is open, remembered together with the result it belongs to.
  const [open, setOpen] = useState<{ of: object; index: number } | null>(null);

  const results = useRef<HTMLElement>(null);
  // The fix that was applied last, and the code it led to.
  const [applied, setApplied] = useState<{ title: string; code: string } | null>(null);

  // After an edit the line numbers no longer fit, so the underlines are taken away.
  const outdated = scanned !== null && scanned.code !== code;
  const index = open && open.of === scanned ? open.index : null;
  const findings = scanned && !outdated ? scanned.result.findings : NOTHING;

  async function upload(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.target.files?.[0];
    e.target.value = ""; // choosing the same file again must work
    if (!file) return;
    if (!/\.[cm]?[jt]sx?$/i.test(file.name)) return fail("Choose a .js or .ts file.");
    if (file.size > MAX_CODE_BYTES) return fail("That file is larger than 200 KB.");
    setCode(await file.text(), file.name);
  }

  function apply(fix: Fix): void {
    const fixed = withFix(code, fix.edits);
    setApplied({ title: fix.title, code: fixed });
    // The button that was clicked is about to disappear; the new score is at the top.
    results.current?.focus({ preventScroll: true });
    results.current?.scrollIntoView({ block: "start" });
    void applyFix(fixed);
  }

  return (
    <>
      <title>ShieldLint: find security mistakes in Express code</title>
      <h1 className="text-3xl font-semibold tracking-tight text-balance">
        Find the security mistakes in your Express code
      </h1>
      <p className="text-muted mt-2 max-w-[65ch]">
        Paste a file and see what is wrong, why it is dangerous and how to fix it.
      </p>

      <div className="mt-7 grid gap-x-8 gap-y-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        {/* Stays in view on wide screens, so the marked line is visible next to a long list. */}
        <section aria-label="Your code" className="min-w-0 lg:sticky lg:top-6 lg:self-start">
          <div className="mb-3 flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              className="btn btn-primary"
              disabled={scanning}
              onClick={() => void scan()}
            >
              {scanning ? "Scanning…" : "Scan code"}
            </button>
            <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
              Upload file
            </button>
            <input
              ref={fileInput}
              type="file"
              hidden
              aria-label="Upload a JavaScript or TypeScript file"
              accept=".js,.mjs,.cjs,.jsx,.ts,.mts,.cts,.tsx"
              onChange={(e) => void upload(e)}
            />
            <button type="button" className="btn" onClick={() => setCode(EXAMPLE, "server.js")}>
              Load an example
            </button>
            {filename && (
              <span className="text-muted ml-auto max-w-full truncate text-sm">{filename}</span>
            )}
          </div>
          {error && (
            <p role="alert" className="text-error mb-3">
              {error}
            </p>
          )}
          <CodeEditor
            label="Code to scan. Press Control M to make the Tab key leave the editor."
            value={code}
            filename={filename}
            findings={findings}
            active={index === null ? null : (findings[index] ?? null)}
            onChange={editCode}
            onSubmit={() => void scan()}
          />
          <p className="text-muted mt-3 text-sm">
            Your code is sent to the ShieldLint server to be scanned. It isn’t stored or logged
            unless you choose to save it with a report.
          </p>
        </section>

        <section aria-label="Results" className="min-w-0" ref={results} tabIndex={-1}>
          <p role="status" className="sr-only">
            {scanning
              ? "Scanning"
              : scanned
                ? `Scan finished. Grade ${scanned.result.grade}, ${scanned.result.findings.length} findings.`
                : ""}
          </p>
          {scanned ? (
            <div className="space-y-6">
              {outdated && !scanning && (
                <p className="border-warning border-l-3 pl-3 text-sm">
                  You changed the code. Scan again to update these results.
                </p>
              )}
              <ScoreSummary {...scanned.result} />
              {applied?.code === scanned.code && !outdated && (
                <p className="border-accent border-l-3 pl-3 text-sm">
                  Fix applied: {applied.title}. To undo it, press Ctrl+Z (Cmd+Z on a Mac) in the
                  editor.
                </p>
              )}
              {scanned.result.findings.length > 0 && (
                <div className="border-line bg-surface overflow-hidden rounded-md border">
                  <h2 className="sr-only">Findings</h2>
                  <FindingsList
                    findings={scanned.result.findings}
                    code={scanned.code}
                    open={index}
                    onOpen={(i) => setOpen(i === null ? null : { of: scanned, index: i })}
                    total={Object.values(scanned.result.counts).reduce((a, b) => a + b, 0)}
                    // The edits fit only the code that was scanned.
                    onApply={outdated || scanning ? undefined : apply}
                  />
                </div>
              )}
              <ShareReport
                // A new result needs its own link.
                key={scanned.code}
                submission={{ code: scanned.code, filename: scanned.filename }}
                hasSecrets={scanned.result.hasSecrets}
              />
            </div>
          ) : (
            <div className="border-line text-muted rounded-md border border-dashed p-6">
              <p className="text-ink font-semibold">
                {scanning ? "Scanning your code…" : "Your results will appear here"}
              </p>
              <p className="mt-2">
                You get a grade from A to F and a list of findings. Open a finding to see its line,
                the risk and a fix.
              </p>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
