import ReactMarkdown, { type Components } from "react-markdown";

/**
 * Rule explanations. They come from our own API, and react-markdown builds React elements and
 * never inserts raw HTML, so nothing in them can run as a script.
 */
const components: Components = {
  // Long code lines scroll sideways; tabIndex makes that possible with the keyboard.
  pre: ({ children }) => (
    <pre className="code-block" tabIndex={0}>
      {children}
    </pre>
  ),
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
};

export function Markdown({ children }: { children: string }) {
  return (
    <div className="prose-rule">
      <ReactMarkdown components={components}>{children}</ReactMarkdown>
    </div>
  );
}

/** Explanations start with "### Title". Split it off: pages show it as their own heading. */
export function splitExplanation(markdown: string): { title: string; body: string } {
  const match = /^### (.*)\n+/.exec(markdown);
  return match
    ? { title: match[1]!, body: markdown.slice(match[0].length) }
    : { title: "", body: markdown };
}
