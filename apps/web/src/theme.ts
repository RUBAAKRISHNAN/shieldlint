import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

/** public/theme.js sets the attribute before the first paint; from then on it is the truth. */
const read = (): Theme => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");
const listeners = new Set<() => void>();

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function toggleTheme(): void {
  const next = read() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem("theme", next);
  } catch {
    // Storage is blocked: the choice lasts until the page is closed.
  }
  for (const fn of listeners) fn();
}

export const useTheme = (): Theme => useSyncExternalStore(subscribe, read);
