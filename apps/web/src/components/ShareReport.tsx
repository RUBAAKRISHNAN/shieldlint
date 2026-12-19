import { useId, useState } from "react";
import { ApiError, saveReport, type Submission } from "../api.js";

interface Props {
  submission: Submission;
  hasSecrets: boolean;
}

/** Save the report and show its link. */
export function ShareReport({ submission, hasSecrets }: Props) {
  const id = useId();
  const [saveCode, setSaveCode] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ url: string; codeSaved: boolean } | null>(null);

  async function share(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      const report = await saveReport({ ...submission, saveCode: saveCode && !hasSecrets });
      setSaved({ url: `${location.origin}/r/${report.id}`, codeSaved: report.codeSaved });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "The report could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="border-line border-t pt-5">
      <h2 id={`${id}-title`} className="font-semibold">
        Share this report
      </h2>
      {saved ? (
        <SavedLink {...saved} />
      ) : (
        <>
          <p className="text-muted mt-1 text-sm">
            Anyone with the link can see the score and the findings.
          </p>
          <div className="mt-3 flex items-start gap-2.5">
            <input
              type="checkbox"
              id={id}
              checked={saveCode && !hasSecrets}
              disabled={hasSecrets}
              onChange={(e) => setSaveCode(e.target.checked)}
              aria-describedby={hasSecrets ? `${id}-why` : undefined}
              className="accent-accent mt-1 size-4"
            />
            <div className="text-sm">
              <label htmlFor={id} className={hasSecrets ? "text-muted" : ""}>
                Save code with report
              </label>
              {hasSecrets && (
                <p id={`${id}-why`} className="mt-0.5">
                  Not possible: your code contains a secret, and the link would make it public. The
                  report itself can still be shared.
                </p>
              )}
            </div>
          </div>
          <button type="button" className="btn mt-4" disabled={saving} onClick={() => void share()}>
            {saving ? "Creating link…" : "Create link"}
          </button>
          {error && (
            <p role="alert" className="text-error mt-3 text-sm">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}

function SavedLink({ url, codeSaved }: { url: string; codeSaved: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="status">
      <p className="text-muted mt-1 text-sm">
        Link created. {codeSaved ? "Your code is saved with it." : "Your code was not saved."}
      </p>
      <div className="mt-3 flex gap-2">
        <input
          readOnly
          value={url}
          aria-label="Link to the report"
          onFocus={(e) => e.target.select()}
          className="border-control bg-surface min-w-0 grow rounded-md border px-3 text-sm"
        />
        <button
          type="button"
          className="btn btn-primary"
          onClick={() =>
            // Can be refused by the browser; the link is selectable right next to the button.
            void navigator.clipboard.writeText(url).then(
              () => setCopied(true),
              () => {},
            )
          }
        >
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
      <p className="mt-3 text-sm">
        <a href={url} className="link">
          Open the report
        </a>
      </p>
    </div>
  );
}
