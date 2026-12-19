import { lazy, Suspense, type ComponentProps } from "react";

// Monaco is several megabytes. Loading it separately shows the rest of the page at once.
const MonacoEditor = lazy(() => import("./MonacoEditor.js"));

export function CodeEditor(props: ComponentProps<typeof MonacoEditor>) {
  return (
    <div className="border-line bg-surface h-[26rem] overflow-hidden rounded-md border lg:h-[38rem]">
      <Suspense fallback={<p className="text-muted p-4 text-sm">Loading the editor…</p>}>
        <MonacoEditor {...props} />
      </Suspense>
    </div>
  );
}
