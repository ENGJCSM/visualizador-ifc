import { buildReportHtml, toCsv, type IfcViewer } from "@vifc/viewer-core";
import { useEffect, useRef, useState } from "react";
import type { ModelState } from "./App";
import { downloadText } from "./download";

interface Props {
  viewer: IfcViewer;
  models: ModelState[];
  onClose: () => void;
}

interface Generated {
  html: string;
  classesCsv: string;
  storeysCsv: string;
  name: string;
}

export function ReportView({ viewer, models, onClose }: Props) {
  const [modelId, setModelId] = useState(models[0]?.id ?? "");
  const [progress, setProgress] = useState<string>("");
  const [report, setReport] = useState<Generated | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const m = models.find((x) => x.id === modelId);
    if (!m) return;
    let stale = false;
    setReport(null);
    const ids = m.categories.flatMap((c) => c.localIds);
    setProgress(`Lendo propriedades de ${ids.length} elementos…`);
    viewer
      .getClassSummary(m.id, ids, m.units, (done) => !stale && setProgress(`Lendo propriedades: ${done} de ${ids.length}…`))
      .then((classes) => {
        if (stale) return;
        const project = m.tree[0];
        const html = buildReportHtml({
          modelName: m.name,
          generatedAt: new Date(),
          units: m.units,
          storeys: m.storeys,
          classes,
          totalElements: ids.length,
          projectName: project?.name ?? null,
        });
        const classesCsv = toCsv({
          header: ["Classe", "Quantidade", "Volume (m³)", "Origem do volume", "Elementos com volume", "Área (m²)", "Origem da área", "Elementos com área", "Comprimento (m)", "Origem do comprimento", "Elementos com comprimento"],
          rows: classes.map((c) => [
            c.category, c.count,
            c.volume?.total ?? null, c.volume?.source ?? null, c.volume?.withValue ?? 0,
            c.area?.total ?? null, c.area?.source ?? null, c.area?.withValue ?? 0,
            c.length?.total ?? null, c.length?.source ?? null, c.length?.withValue ?? 0,
          ]),
        });
        const storeysCsv = toCsv({
          header: ["Pavimento", "Cota (m)", "Altura piso a piso (m)", "Elementos"],
          rows: m.storeys.map((s) => [s.name, s.elevationM, s.heightM, s.elements]),
        });
        setReport({ html, classesCsv, storeysCsv, name: m.name });
        setProgress("");
      })
      .catch((e: unknown) => setProgress(`Falha ao gerar o relatório: ${String(e)}`));
    return () => {
      stale = true;
    };
  }, [modelId, models, viewer]);

  return (
    <div className="overlay">
      <div className="report-bar">
        <strong>Relatórios</strong>
        {models.length > 1 && (
          <select value={modelId} onChange={(e) => setModelId(e.target.value)}>
            {models.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        )}
        <span className="muted">{progress}</span>
        <span className="spacer" />
        <button disabled={!report} onClick={() => frame.current?.contentWindow?.print()}>Imprimir / PDF</button>
        <button disabled={!report} onClick={() => report && downloadText(`Relatorio - ${report.name}.html`, report.html, "text/html")}>Baixar relatório (HTML)</button>
        <button disabled={!report} onClick={() => report && downloadText(`Quantitativos - ${report.name}.csv`, report.classesCsv, "text/csv")}>Quantitativos (CSV)</button>
        <button disabled={!report} onClick={() => report && downloadText(`Pavimentos - ${report.name}.csv`, report.storeysCsv, "text/csv")}>Pavimentos (CSV)</button>
        <button className="close" onClick={onClose} title="Fechar">✕</button>
      </div>
      {report ? <iframe ref={frame} className="report-frame" srcDoc={report.html} title="Relatório" /> : <div className="report-wait">{progress || "Preparando…"}</div>}
    </div>
  );
}
