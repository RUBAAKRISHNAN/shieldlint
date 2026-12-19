import { Link, useParams } from "react-router";
import { getRules } from "../api.js";
import { SEVERITY } from "../components/FindingsList.js";
import { Markdown, splitExplanation } from "../components/Markdown.js";
import { PageTitle } from "../components/PageTitle.js";
import { useLoad } from "../useLoad.js";
import { NotFoundPage } from "./NotFoundPage.js";

export function RulePage() {
  const id = useParams().id?.toUpperCase();
  const rules = useLoad("rules", getRules);
  if (rules.state === "loading") return <p role="status">Loading the rule…</p>;
  if (rules.state === "failed")
    return (
      <p role="alert" className="text-error">
        {rules.error.message}
      </p>
    );

  const index = rules.data.findIndex((r) => r.id === id);
  const rule = rules.data[index];
  if (!rule) return <NotFoundPage />;
  const { title, body } = splitExplanation(rule.explanation);
  const { label, color } = SEVERITY[rule.severity];
  const previous = rules.data[index - 1];
  const next = rules.data[index + 1];

  return (
    <article className="max-w-[70ch]">
      <PageTitle>{`${rule.id}: ${title || rule.name}`}</PageTitle>
      <Link to="/rules" className="link text-sm">
        All rules
      </Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight text-balance">
        {title || rule.name}
      </h1>
      <p className="text-muted mt-2 mb-7">
        {rule.id}, reported as <span className={`font-semibold ${color}`}>{label}</span>
      </p>
      <Markdown>{body}</Markdown>
      <section className="mt-8">
        <h2 className="mb-2 font-semibold">Turn it off for one line</h2>
        <pre className="code-block" tabIndex={0}>
          {`// shieldlint-disable-next-line ${rule.id} -- reason`}
        </pre>
      </section>
      <nav
        aria-label="Other rules"
        className="border-line mt-10 flex justify-between gap-6 border-t pt-5 text-sm"
      >
        {previous ? (
          <Link to={`/rules/${previous.id}`} className="link">
            Previous: {previous.id}
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link to={`/rules/${next.id}`} className="link">
            Next: {next.id}
          </Link>
        )}
      </nav>
    </article>
  );
}
