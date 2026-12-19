import { Link } from "react-router";
import { getRules } from "../api.js";
import { SEVERITY } from "../components/FindingsList.js";
import { splitExplanation } from "../components/Markdown.js";
import { PageTitle } from "../components/PageTitle.js";
import { useLoad } from "../useLoad.js";

export function RulesPage() {
  const rules = useLoad("rules", getRules);
  return (
    <>
      <PageTitle>Rules</PageTitle>
      <h1 className="text-3xl font-semibold tracking-tight">What ShieldLint checks</h1>
      <p className="text-muted mt-2 max-w-[65ch]">
        Each rule has a page with the risk, an example attack and the fix.
      </p>
      {rules.state === "loading" && (
        <p role="status" className="mt-7">
          Loading the rules…
        </p>
      )}
      {rules.state === "failed" && (
        <p role="alert" className="text-error mt-7">
          {rules.error.message}
        </p>
      )}
      {rules.state === "ready" && (
        <ul className="divide-line border-line mt-7 max-w-4xl divide-y border-y">
          {rules.data.map((rule) => {
            const { label, color } = SEVERITY[rule.severity];
            return (
              <li
                key={rule.id}
                className="relative grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[4rem_1fr_5rem]"
              >
                <span className="text-muted">{rule.id}</span>
                <div>
                  <Link
                    to={`/rules/${rule.id}`}
                    // The ::after covers the whole row, so all of it can be clicked.
                    className="font-semibold underline-offset-3 after:absolute after:inset-0 hover:underline"
                  >
                    {splitExplanation(rule.explanation).title || rule.name}
                  </Link>
                  <p className="text-muted mt-0.5">{rule.description}</p>
                </div>
                <span className={`text-sm font-semibold sm:text-right ${color}`}>{label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
