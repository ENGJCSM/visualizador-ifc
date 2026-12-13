import type { IfcViewer, RebarRecord, Selection, TraceRecord } from "@vifc/viewer-core";
import { useEffect, useState } from "react";
import type { ModelState } from "./App";
import { peekAnalysis } from "./analysis";
import { fmtFixed } from "./format";

/** Bloco "Rastreabilidade" do elemento selecionado. */
export function TracePanel({ viewer, model, selection }: { viewer: IfcViewer; model: ModelState | undefined; selection: Selection | null }) {
  const [trace, setTrace] = useState<TraceRecord | null>(null);
  const [rebar, setRebar] = useState<RebarRecord | null>(null);

  useEffect(() => {
    setTrace(null);
    setRebar(null);
    if (!model || !selection) return;
    let stale = false;
    viewer.getTraceability(model.id, [selection.localId], model.tree).then(([t]) => !stale && setTrace(t ?? null));
    const pending = peekAnalysis(model.id);
    if (pending) {
      // Se a análise de armaduras já foi feita (ou estiver em andamento), mostramos os dados da barra.
      void pending.then((a) => !stale && setRebar(a.rebars.find((r) => r.localId === selection.localId) ?? null));
    }
    return () => {
      stale = true;
    };
  }, [viewer, model, selection]);

  if (!trace) return null;
  const row = (k: string, v: string | null | undefined, hint?: string) => (
    <tr>
      <th>{k}</th>
      <td title={hint}>{v || "—"}</td>
    </tr>
  );
  return (
    <details open className="trace">
      <summary>Rastreabilidade</summary>
      <table>
        <tbody>
          {row("GlobalId", trace.guid)}
          {row("Tag (origem)", trace.tag)}
          {row("Tipo", trace.typeName ?? trace.objectType)}
          {row("Material", trace.materials.length ? `${trace.materials.join("; ")}${trace.materialSource === "tipo" ? " (herdado do tipo)" : ""}` : "não associado no IFC")}
          {row("Pavimento", trace.storey)}
          {row("Disciplina", `${trace.discipline} (${trace.criterion})`)}
          {rebar && row("Designação", rebar.designation)}
          {rebar && row("Diâmetro", rebar.radiusM !== null ? `${fmtFixed(rebar.radiusM * 2000, 1)} mm` : null, rebar.radiusSource)}
          {rebar && row("Comprimento", rebar.lengthM !== null ? `${fmtFixed(rebar.lengthM, 3)} m` : null, rebar.lengthSource)}
          {rebar && row("Massa", rebar.radiusM !== null && rebar.lengthM !== null ? `${fmtFixed(Math.PI * rebar.radiusM ** 2 * rebar.lengthM * 7850, 3)} kg` : null)}
          {rebar && row("Hospedeiro", rebar.hostLabel ? `${rebar.hostLabel} (${rebar.hostConfidence === "contida" ? "barra inteira dentro" : "centro dentro"})` : "não identificado")}
        </tbody>
      </table>
    </details>
  );
}
