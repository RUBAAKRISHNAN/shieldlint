import type { Grade, SeverityCounts } from "@shieldlint/core";

const VERDICT: Record<Grade, string> = {
  A: "Very little to fix",
  B: "A few things to fix",
  C: "Several problems to fix",
  D: "Serious problems to fix",
  F: "Not safe to deploy",
};
const GRADE_COLOR: Record<Grade, string> = {
  A: "text-accent",
  B: "text-accent",
  C: "text-warning",
  D: "text-error",
  F: "text-error",
};

interface Props {
  score: number;
  grade: Grade;
  counts: SeverityCounts;
  incomplete: boolean;
}

export function ScoreSummary({ score, grade, counts, incomplete }: Props) {
  const total = counts.error + counts.warning + counts.info;
  return (
    <div>
      <div className="flex items-center gap-5">
        <p className={`text-7xl leading-none font-semibold ${GRADE_COLOR[grade]}`}>
          <span className="sr-only">Grade </span>
          {grade}
        </p>
        <div>
          <p className="text-lg font-semibold">
            {total === 0 ? "No problems found" : VERDICT[grade]}
          </p>
          <p className="text-muted">Score: {score} out of 100</p>
        </div>
      </div>
      <dl className="border-line mt-5 grid grid-cols-3 border-y">
        {(
          [
            ["Errors", counts.error, "text-error"],
            ["Warnings", counts.warning, "text-warning"],
            ["Info", counts.info, "text-info"],
          ] as const
        ).map(([label, n, color]) => (
          <div key={label} className="flex flex-col-reverse py-2.5">
            <dt className="text-muted text-sm">{label}</dt>
            <dd className={`text-2xl font-semibold tabular-nums ${n > 0 ? color : "text-muted"}`}>
              {n}
            </dd>
          </div>
        ))}
      </dl>
      {incomplete && (
        <p className="border-warning mt-4 border-l-3 pl-3 text-sm">
          This code has syntax errors, so some problems may be missing and the score may be too
          high.
        </p>
      )}
    </div>
  );
}
