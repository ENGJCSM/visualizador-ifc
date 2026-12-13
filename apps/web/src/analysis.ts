import {
  summarizeRebars,
  summarizeTraceability,
  type ElementProperties,
  type IfcViewer,
  type RebarRecord,
  type RebarSummary,
  type TraceRecord,
  type TraceSummary,
} from "@vifc/viewer-core";
import type { ModelState } from "./App";

export interface Analysis {
  traces: Array<TraceRecord & { props: ElementProperties }>;
  traceSummary: TraceSummary;
  rebars: RebarRecord[];
  rebarSummary: RebarSummary;
}

const cache = new Map<string, Promise<Analysis>>();

/** Rastreabilidade + armaduras de um modelo, calculadas uma única vez por sessão. */
export function getAnalysis(viewer: IfcViewer, m: ModelState, onProgress?: (text: string) => void): Promise<Analysis> {
  let p = cache.get(m.id);
  if (!p) {
    p = (async () => {
      const ids = m.categories.flatMap((c) => c.localIds);
      const traces = await viewer.getTraceability(m.id, ids, m.tree, (done) => onProgress?.(`Rastreando elementos: ${done} de ${ids.length}…`));
      onProgress?.("Lendo a geometria das armaduras no arquivo IFC…");
      const rebars = await viewer.getRebarRecords(m.id, m.file, traces, m.units.length.toSI);
      return { traces, traceSummary: summarizeTraceability(traces), rebars, rebarSummary: summarizeRebars(rebars) };
    })();
    p.catch(() => cache.delete(m.id));
    cache.set(m.id, p);
  }
  return p;
}

export const forgetAnalysis = (modelId: string) => cache.delete(modelId);

/** A análise já pedida para este modelo (sem disparar uma nova). */
export const peekAnalysis = (modelId: string) => cache.get(modelId);
