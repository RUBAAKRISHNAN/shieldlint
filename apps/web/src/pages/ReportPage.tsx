import { useState } from "react";
import { Link, useParams } from "react-router";
import { ApiError, getReport, type Report } from "../api.js";
import { CodeEditor } from "../components/CodeEditor.js";
import { FindingsList } from "../components/FindingsList.js";
import { PageTitle } from "../components/PageTitle.js";
import { ScoreSummary } from "../components/ScoreSummary.js";
import { useLoad } from "../useLoad.js";

export function ReportPage() {
  const { id = "" } = useParams();
  const report = useLoad(id, (signal) => getReport(id, signal));

  if (report.state === "loading") return <p role="status">Loading the report…</p>;
  if (report.state === "failed") {
    const { status, message } = report.error as ApiError;
    // 400: the id isn't even shaped like one, usually a link that was cut off.
    const missing = status === 404 || status === 400;
    return (
      <>
        <PageTitle>Report not available</PageTitle>
        <h1 className="text-3xl font-semibold tracking-tight">
          {missing ? "This report doesn’t exist" : "The report could not be loaded"}
        </h1>
        <p className="mt-3">{missing ? "Check that the link is complete." : message}</p>
        <ScanLink />
      </>
    );
  }
  return <ReportView key={id} report={report.data} />;
}

function ReportView({ report }: { report: Report }) {
  const [open, setOpen] = useState<number | null>(null);
  const { code, findings, counts } = report;
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "short" });

  const results = (
    <div className="min-w-0 space-y-6">
      <ScoreSummary {...report} />
      {findings.length > 0 && (
        <div className="border-line bg-surface overflow-hidden rounded-md border">
          <h2 className="sr-only">Findings</h2>
          <FindingsList
            findings={findings}
            code={code}
            open={open}
            onOpen={setOpen}
            total={counts.error + counts.warning + counts.info}
          />
        </div>
      )}
    </div>
  );

  return (
    <>
      <PageTitle>{`Security report, grade ${report.grade}`}</PageTitle>
      <h1 className="text-3xl font-semibold tracking-tight">Security report</h1>
      <p className="text-muted mt-2">
        Created <time dateTime={report.createdAt}>{date.format(new Date(report.createdAt))}</time>.
        {code === null && " The code was not saved with this report."}
      </p>
      {code === null ? (
        <div className="mt-7 max-w-3xl">{results}</div>
      ) : (
        <div className="mt-7 grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section aria-label="Scanned code" className="min-w-0 lg:sticky lg:top-6 lg:self-start">
            <CodeEditor
              label="Scanned code, read-only"
              readOnly
              value={code}
              findings={findings}
              active={open === null ? null : (findings[open] ?? null)}
            />
          </section>
          {results}
        </div>
      )}
      <ScanLink />
    </>
  );
}

function ScanLink() {
  return (
    <p className="mt-8">
      <Link to="/" className="link">
        Scan your own code
      </Link>
    </p>
  );
}
