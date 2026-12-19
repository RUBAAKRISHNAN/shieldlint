import { useEffect, useState } from "react";

export type Loaded<T> =
  { state: "loading" } | { state: "ready"; data: T } | { state: "failed"; error: Error };

/** Load something when a page opens or `key` changes. Results for an old key are ignored. */
export function useLoad<T>(key: string, load: (signal: AbortSignal) => Promise<T>): Loaded<T> {
  const [result, setResult] = useState<{ key: string; value: Loaded<T> }>();
  useEffect(() => {
    const controller = new AbortController();
    const settle = (value: Loaded<T>): void => {
      if (!controller.signal.aborted) setResult({ key, value });
    };
    load(controller.signal).then(
      (data) => settle({ state: "ready", data }),
      (error: Error) => settle({ state: "failed", error }),
    );
    return () => controller.abort();
    // `load` is a new function on every render; `key` says when the data really changes.
  }, [key]);
  return result?.key === key ? result.value : { state: "loading" };
}
