import {
  crossCheckSteel,
  eberickInfo,
  normalizeDiameter,
  summarizeEberick,
  summarizeRebars,
  summarizeTraceability,
  type EberickRow,
  type EberickSummary,
  type ElementProperties,
  type IfcViewer,
  type RebarRecord,
  type RebarSummary,
  type SteelCheckRow,
  type TraceRecord,
  type TraceSummary,
} from "@vifc/viewer-core";
import type { ModelState } from "./App";

export interface Analysis {
  traces: Array<TraceRecord & { props: ElementProperties }>;
  traceSummary: TraceSummary;
  rebars: RebarRecord[];
  rebarSummary: RebarSummary;
  eberickRows: EberickRow[];
  eberick: EberickSummary;
  /** Aço declarado nos quantitativos do Eberick × medido nas barras 3D, por bitola. */
  steelCheck: SteelCheckRow[];
}

const cache = new Map<string, Promise<Analysis>>();

const byNormalized = (m: ReadonlyMap<number, number>) => {
  const out = new Map<number, number>();
  for (const [d, kg] of m) {
    const k = normalizeDiameter(d);
    out.set(k, (out.get(k) ?? 0) + kg);
  }
  return out;
};

/** Rastreabilidade + armaduras + Eberick de um modelo, calculadas uma única vez por sessão. */
export function getAnalysis(viewer: IfcViewer, m: ModelState, onProgress?: (text: string) => void): Promise<Analysis> {
  let p = cache.get(m.id);
  if (!p) {
    p = (async () => {
      const ids = m.categories.flatMap((c) => c.localIds);
      const traces = await viewer.getTraceability(m.id, ids, m.tree, (done) => onProgress?.(`Rastreando elementos: ${done} de ${ids.length}…`));
      onProgress?.("Lendo a geometria das armaduras no arquivo IFC…");
      const rebars = await viewer.getRebarRecords(m.id, m.file, traces, m.units.length.toSI);
      const rebarSummary = summarizeRebars(rebars);
      const eberickRows: EberickRow[] = traces
        .filter((t) => t.category !== "IFCREINFORCINGBAR")
        .map((t) => ({ localId: t.localId, category: t.category, name: t.name, storey: t.storey, info: eberickInfo(t.props) }))
        .filter((r) => r.info.isEberick);
      const eberick = summarizeEberick(eberickRows);
      const steelCheck = eberick.steelByDiameter.size && rebars.length ? crossCheckSteel(byNormalized(eberick.steelByDiameter), byNormalized(rebarSummary.massByDiameter)) : [];
      return { traces, traceSummary: summarizeTraceability(traces), rebars, rebarSummary, eberickRows, eberick, steelCheck };
    })();
    p.catch(() => cache.delete(m.id));
    cache.set(m.id, p);
  }
  return p;
}

export const forgetAnalysis = (modelId: string) => cache.delete(modelId);

/** A análise já pedida para este modelo (sem disparar uma nova). */
export const peekAnalysis = (modelId: string) => cache.get(modelId);
