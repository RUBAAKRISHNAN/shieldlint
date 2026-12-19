/** The code being checked and its result. Lives above the pages, so it survives navigation. */
import { createContext, use, useMemo, useRef, useState, type ReactNode } from "react";
import { ApiError, MAX_CODE_BYTES, scanCode, type ScanResult } from "./api.js";

interface ScanState {
  code: string;
  filename: string | undefined;
  scanning: boolean;
  error: string | null;
  /** The last result, with the exact code it belongs to. */
  scanned: { code: string; filename: string | undefined; result: ScanResult } | null;
  setCode(code: string, filename?: string): void;
  editCode(code: string): void;
  fail(message: string): void;
  scan(): Promise<void>;
  /** Put a fixed version in the editor and scan it. */
  applyFix(code: string): Promise<void>;
}

const Context = createContext<ScanState | null>(null);

export function ScanProvider({ children }: { children: ReactNode }) {
  const [source, setSource] = useState<{ code: string; filename?: string }>({ code: "" });
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanned, setScanned] = useState<ScanState["scanned"]>(null);
  const latest = useRef(0);

  const value = useMemo<ScanState>(() => {
    const replace = (next: { code: string; filename?: string }): void => {
      latest.current++; // an answer that is still on its way belongs to the old code
      setScanning(false);
      setSource(next);
      setScanned(null);
      setError(null);
    };
    return {
      code: source.code,
      filename: source.filename,
      scanning,
      error,
      scanned,
      setCode: (code, filename) => replace({ code, filename }),
      // An emptied editor is a new start: forget the uploaded file's name as well.
      editCode: (code) => (code === "" ? replace({ code }) : setSource((s) => ({ ...s, code }))),
      fail: setError,
      scan: () => run(source),
      applyFix(code) {
        const next = { ...source, code };
        setSource(next);
        return run(next);
      },
    };

    async function run({ code, filename }: typeof source): Promise<void> {
      if (code.trim() === "") return setError("Paste some code first.");
      if (new Blob([code]).size > MAX_CODE_BYTES)
        return setError("The code is larger than 200 KB. Scan one file at a time.");
      const id = ++latest.current;
      setScanning(true);
      setError(null);
      try {
        const result = await scanCode({ code, filename });
        if (id === latest.current) setScanned({ code, filename, result });
      } catch (e) {
        if (id !== latest.current) return;
        setScanned(null);
        setError(e instanceof ApiError ? e.message : "The scan failed.");
      } finally {
        if (id === latest.current) setScanning(false);
      }
    }
  }, [source, scanning, error, scanned]);

  return <Context value={value}>{children}</Context>;
}

export function useScan(): ScanState {
  const state = use(Context);
  if (!state) throw new Error("useScan needs a ScanProvider");
  return state;
}
