/**
 * Exporters refuse a model they cannot write (a FullProf phase with no
 * tabulated space-group symbol, a GSAS-II sample term that is not a finite
 * number, …) by throwing. A click handler that lets that escape does nothing
 * visible — or, in a render, takes the page down — so every export and
 * download handler runs through here and the person is told in one plain line.
 */

/** The one line a refused export shows: the exporter's own message, unchanged. */
export function exportStoppedText(e: unknown): string {
  return `Export stopped: ${e instanceof Error ? e.message : String(e)}`;
}

/** `run`, with a refusal said through `report` instead of thrown. True when it ran through. */
export function runExport(run: () => void, report: (text: string) => void): boolean {
  try {
    run();
    return true;
  } catch (e) {
    report(exportStoppedText(e));
    return false;
  }
}

/** `run` as a click handler that reports a refusal (see runExport). */
export function guardExport(run: () => void, report: (text: string) => void): () => void {
  return () => { runExport(run, report); };
}
