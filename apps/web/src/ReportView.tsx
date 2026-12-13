import { buildRebarHtml, buildReportHtml, buildTraceabilityHtml, toCsv, type IfcViewer } from "@vifc/viewer-core";
import { useEffect, useRef, useState } from "react";
import type { ModelState } from "./App";
import { getAnalysis } from "./analysis";
import { downloadText } from "./download";

type Kind = "geral" | "rastreabilidade" | "armaduras";

interface Props {
  viewer: IfcViewer;
  models: ModelState[];
  initial?: Kind;
  onClose: () => void;
}

interface Generated {
  html: string;
  name: string;
  files: Array<{ label: string; filename: string; content: string; type: string }>;
}

const safe = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");

export function ReportView({ viewer, models, initial = "geral", onClose }: Props) {
  const [modelId, setModelId] = useState(models[0]?.id ?? "");
  const [kind, setKind] = useState<Kind>(initial);
  const [progress, setProgress] = useState("");
  const [report, setReport] = useState<Generated | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const m = models.find((x) => x.id === modelId);
    if (!m) return;
    let stale = false;
    const say = (t: string) => !stale && setProgress(t);
    setReport(null);
    const now = new Date();
    (async (): Promise<Generated> => {
      const ids = m.categories.flatMap((c) => c.localIds);
      if (kind === "geral") {
        say(`Lendo propriedades de ${ids.length} elementos…`);
        const classes = await viewer.getClassSummary(m.id, ids, m.units, (d) => say(`Lendo propriedades: ${d} de ${ids.length}…`));
        return {
          name: m.name,
          html: buildReportHtml({ modelName: m.name, generatedAt: now, units: m.units, storeys: m.storeys, classes, totalElements: ids.length, projectName: m.tree[0]?.name ?? null }),
          files: [
            {
              label: "Quantitativos (CSV)",
              filename: `Quantitativos - ${m.name}.csv`,
              type: "text/csv",
              content: toCsv({
                header: ["Classe", "Quantidade", "Volume (m³)", "Origem do volume", "Elementos com volume", "Área (m²)", "Origem da área", "Elementos com área", "Comprimento (m)", "Origem do comprimento", "Elementos com comprimento"],
                rows: classes.map((c) => [c.category, c.count, c.volume?.total ?? null, c.volume?.source ?? null, c.volume?.withValue ?? 0, c.area?.total ?? null, c.area?.source ?? null, c.area?.withValue ?? 0, c.length?.total ?? null, c.length?.source ?? null, c.length?.withValue ?? 0]),
              }),
            },
            {
              label: "Pavimentos (CSV)",
              filename: `Pavimentos - ${m.name}.csv`,
              type: "text/csv",
              content: toCsv({ header: ["Pavimento", "Cota (m)", "Altura piso a piso (m)", "Elementos"], rows: m.storeys.map((s) => [s.name, s.elevationM, s.heightM, s.elements]) }),
            },
          ],
        };
      }
      const a = await getAnalysis(viewer, m, say);
      if (kind === "rastreabilidade") {
        return {
          name: m.name,
          html: buildTraceabilityHtml({ modelName: m.name, generatedAt: now, records: a.traces, summary: a.traceSummary }),
          files: [
            {
              label: "Rastreabilidade (CSV)",
              filename: `Rastreabilidade - ${m.name}.csv`,
              type: "text/csv",
              content: toCsv({
                header: ["GlobalId", "Tag", "Classe", "Nome", "Tipo", "Materiais", "Origem do material", "Pavimento", "Disciplina", "Critério da disciplina"],
                rows: a.traces.map((t) => [t.guid, t.tag, t.category, t.name, t.typeName ?? t.objectType, t.materials.join(" | "), t.materialSource ?? null, t.storey, t.discipline, t.criterion]),
              }),
            },
          ],
        };
      }
      return {
        name: m.name,
        html: buildRebarHtml({ modelName: m.name, generatedAt: now, bars: a.rebars, summary: a.rebarSummary }),
        files: [
          {
            label: "Armaduras (CSV)",
            filename: `Armaduras - ${m.name}.csv`,
            type: "text/csv",
            content: toCsv({
              header: ["GlobalId", "Tag", "Designação", "Diâmetro (mm)", "Origem do diâmetro", "Comprimento (m)", "Origem do comprimento", "Massa (kg)", "Pavimento", "Material", "Hospedeiro", "Classe do hospedeiro", "GlobalId do hospedeiro", "Confiança do hospedeiro"],
              rows: a.rebars.map((b) => [
                b.guid, b.tag, b.designation,
                b.radiusM !== null ? b.radiusM * 2000 : null, b.radiusSource,
                b.lengthM, b.lengthSource,
                b.radiusM !== null && b.lengthM !== null ? Math.PI * b.radiusM ** 2 * b.lengthM * a.rebarSummary.densityKgM3 : null,
                b.storey, b.material, b.hostLabel, b.hostCategory, b.hostGuid,
                b.hostConfidence === "contida" ? "barra inteira dentro" : b.hostConfidence === "centro" ? "centro dentro" : "não identificado",
              ]),
            }),
          },
        ],
      };
    })()
      .then((r) => {
        if (stale) return;
        setReport(r);
        setProgress("");
      })
      .catch((e: unknown) => say(`Falha ao gerar o relatório: ${String(e)}`));
    return () => {
      stale = true;
    };
  }, [modelId, kind, models, viewer]);

  const title = { geral: "Relatorio", rastreabilidade: "Rastreabilidade", armaduras: "Armaduras" }[kind];
  return (
    <div className="overlay">
      <div className="report-bar">
        <strong>Relatórios</strong>
        <nav className="tabs inline">
          {(["geral", "rastreabilidade", "armaduras"] as Kind[]).map((k) => (
            <button key={k} className={kind === k ? "active" : ""} onClick={() => setKind(k)}>
              {{ geral: "Geral", rastreabilidade: "Rastreabilidade", armaduras: "Armaduras" }[k]}
            </button>
          ))}
        </nav>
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
        <button disabled={!report} onClick={() => report && downloadText(safe(`${title} - ${report.name}.html`), report.html, "text/html")}>Baixar (HTML)</button>
        {report?.files.map((f) => (
          <button key={f.label} onClick={() => downloadText(safe(f.filename), f.content, f.type)}>{f.label}</button>
        ))}
        <button className="close" onClick={onClose} title="Fechar">✕</button>
      </div>
      {report ? <iframe ref={frame} className="report-frame" srcDoc={report.html} title="Relatório" /> : <div className="report-wait">{progress || "Preparando…"}</div>}
    </div>
  );
}
