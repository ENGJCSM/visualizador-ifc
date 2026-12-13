import { buildEberickHtml, type IfcViewer } from "@vifc/viewer-core";
import { useState } from "react";
import type { ModelState } from "./App";
import { getAnalysis, type Analysis } from "./analysis";
import { downloadText } from "./download";
import { fmtFixed } from "./format";

interface Props {
  viewer: IfcViewer;
  model: ModelState;
  onStatus: (text: string) => void;
}

const csvNum = (v: number | null, d = 3) => (v === null ? "" : v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }));
const csvTxt = (s: string | null) => `"${(s ?? "").replace(/"/g, '""')}"`;

export function EberickPanel({ viewer, model, onStatus }: Props) {
  const [a, setA] = useState<Analysis | null>(null);
  const [busy, setBusy] = useState("");
  const scan = model.scan;
  const app = scan?.application;
  const fromEberick = /eberick/i.test(`${app?.name ?? ""} ${scan?.header.originatingSystem ?? ""}`);

  const run = async () => {
    setBusy("Iniciando…");
    try {
      setA(await getAnalysis(viewer, model, setBusy));
    } catch (e) {
      onStatus(`Falha na leitura dos dados do Eberick: ${String(e)}`);
    }
    setBusy("");
  };

  const origin = (
    <table className="storeys kv">
      <tbody>
        <tr><th>Programa</th><td>{[app?.name, app?.version].filter(Boolean).join(" ") || scan?.header.originatingSystem || "—"}</td></tr>
        {scan?.header.originatingSystem && app?.name && <tr><th>Sistema</th><td>{scan.header.originatingSystem}</td></tr>}
        <tr><th>Exportado em</th><td>{scan?.header.timeStamp?.replace("T", " ") ?? "—"}</td></tr>
        <tr><th>Esquema</th><td>{[scan?.header.schema, ...(scan?.header.description ?? []).filter((d) => /view/i.test(d))].filter(Boolean).join(" · ") || "—"}</td></tr>
        <tr><th>Unidade</th><td>{scan?.units.lengthLabel ?? "—"}</td></tr>
      </tbody>
    </table>
  );

  if (!a) {
    return (
      <div className="rebar">
        {origin}
        {scan?.schema.warnings.map((w) => <p key={w} className="warn small">⚠ {w} Prefira exportar em "IFC 4" no Eberick.</p>)}
        {!fromEberick && <p className="muted small">Este arquivo não parece ter sido exportado pelo Eberick; ainda assim, procuro os conjuntos AltoQi_Eberick.</p>}
        <button className="button" disabled={!!busy} onClick={() => void run()}>
          {busy ? busy : "Ler dados do Eberick"}
        </button>
      </div>
    );
  }

  const s = a.eberick;
  if (s.eberickElements === 0) {
    return (
      <div className="rebar">
        {origin}
        <p className="muted">Nenhum conjunto de propriedades AltoQi_Eberick foi encontrado. No Eberick, marque "Exportar PropertySets" e "Quantitativos" no perfil de exportação (Opções modelos 3D).</p>
      </div>
    );
  }

  const paint = async (ids: number[], color: string, label: string) => {
    if (!ids.length) return;
    await viewer.showAll();
    const all = model.categories.flatMap((c) => c.localIds);
    const set = new Set(ids);
    await viewer.colorize(model.id, [
      { localIds: all.filter((id) => !set.has(id)), color: "#9aa4ae", opacity: 0.12 },
      { localIds: ids, color },
    ]);
    await viewer.focus(model.id, ids);
    onStatus(label);
  };
  const st = s.status;
  const steelRows = s.items.filter((i) => i.kind === "armadura" || i.kind === "tela" || i.kind === "protensao");

  const exportCsv = () => {
    const head = ["Elemento", "Tipo", "Pavimento", "Status", "Seção (cm)", "Concreto", "Insumo", "Quantidade", "Unidade"].join(";");
    const lines = a.eberickRows.flatMap((r) =>
      (r.info.items.length ? r.info.items : [null]).map((it) =>
        [
          csvTxt(r.name),
          csvTxt(r.info.elementType ?? r.category),
          csvTxt(r.storey),
          csvTxt(r.info.status === "nao-dimensionado" ? "Não dimensionado" : r.info.status === "dimensionado" ? "Dimensionado" : r.info.status === "erro" ? "Erro" : ""),
          csvTxt(r.info.section),
          csvTxt(r.info.concreteClass),
          csvTxt(it?.spec ?? ""),
          it ? csvNum(it.value, it.unit === "kg" ? 2 : 4) : "",
          csvTxt(it?.unit ?? ""),
        ].join(";"),
      ),
    );
    downloadText(`${model.name} - Quantitativos Eberick.csv`, "﻿" + [head, ...lines].join("\r\n"), "text/csv");
  };
  const exportHtml = () =>
    downloadText(
      `${model.name} - Relatório Eberick.html`,
      buildEberickHtml({ modelName: model.name, generatedAt: new Date(), scan, summary: s, rows: a.eberickRows, steelCheck: a.steelCheck, rebarCount: a.rebarSummary.count }),
      "text/html",
    );

  return (
    <div className="rebar">
      {origin}
      {scan?.schema.warnings.map((w) => <p key={w} className="warn small">⚠ {w}</p>)}
      <div className="mini-tiles">
        <div><b>{fmtFixed(s.concreteM3, 2)}</b><span>m³ concreto</span></div>
        <div><b>{fmtFixed(s.formworkM2, 1)}</b><span>m² fôrma</span></div>
        <div><b>{fmtFixed(s.steelKg, 0)}</b><span>kg aço</span></div>
      </div>
      <div className="actions">
        <button className="link" onClick={exportHtml}>Relatório (HTML/PDF)</button>
        <button className="link" onClick={exportCsv}>Quantitativos (CSV)</button>
      </div>

      <h3>Dimensionamento</h3>
      <table className="storeys">
        <tbody>
          <tr onClick={() => void paint(st.dimensionado, "#2fb36d", `${st.dimensionado.length} elementos dimensionados em verde.`)}>
            <td><span className="sw" style={{ background: "#2fb36d" }} />Dimensionados</td><td className="num">{st.dimensionado.length}</td>
          </tr>
          <tr
            className={st["nao-dimensionado"].length ? "alert" : ""}
            onClick={() => void paint(st["nao-dimensionado"], "#e5383b", `${st["nao-dimensionado"].length} elementos NÃO dimensionados em vermelho. Use "Mostrar tudo" para voltar.`)}
          >
            <td><span className="sw" style={{ background: "#e5383b" }} />Não dimensionados</td><td className="num">{st["nao-dimensionado"].length}</td>
          </tr>
          {st.erro.length > 0 && (
            <tr className="alert" onClick={() => void paint(st.erro, "#e5383b", `${st.erro.length} elementos com erro.`)}>
              <td><span className="sw" style={{ background: "#e5383b" }} />Com erro</td><td className="num">{st.erro.length}</td>
            </tr>
          )}
          {st["sem-status"].length > 0 && (
            <tr onClick={() => void paint(st["sem-status"], "#d28e05", `${st["sem-status"].length} elementos sem status de dimensionamento.`)}>
              <td><span className="sw" style={{ background: "#d28e05" }} />Sem status</td><td className="num">{st["sem-status"].length}</td>
            </tr>
          )}
        </tbody>
      </table>

      {a.steelCheck.length > 0 && (
        <>
          <h3>Aço: declarado × barras 3D</h3>
          <table className="storeys">
            <thead><tr><th>Bitola</th><th className="num">Eberick</th><th className="num" title="Massa das barras 3D + 10% de perdas, como o Eberick soma nos quantitativos">3D +10%</th><th className="num">Dif.</th></tr></thead>
            <tbody>
              {a.steelCheck.map((r) => (
                <tr key={r.diameterMm} className={r.ok === false ? "alert" : ""} title={r.ok === null ? "Só aparece em um dos lados" : `Barras 3D: ${fmtFixed(r.measuredKg ?? 0, 1)} kg sem perdas. ${r.ok ? "Confere (até 3%)" : "Diverge mais de 3%: faltam barras no 3D ou os quantitativos estão desatualizados"}`}>
                  <td>ø {fmtFixed(r.diameterMm, 1)}</td>
                  <td className="num">{r.declaredKg === null ? "—" : fmtFixed(r.declaredKg, 1)}</td>
                  <td className="num">{r.measuredWithLossKg === null ? "—" : fmtFixed(r.measuredWithLossKg, 1)}</td>
                  <td className="num">{r.diffPct === null ? "—" : `${r.diffPct > 0 ? "+" : ""}${fmtFixed(r.diffPct, 1)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h3>Aço por bitola (declarado)</h3>
      <table className="storeys">
        <tbody>
          {steelRows.map((i) => (
            <tr key={i.key} onClick={() => void paint(i.localIds, "#338ced", `${i.elements} elementos com ${i.spec}.`)} title="Clique para ver os elementos">
              <td className="ellipsis">{i.spec}</td><td className="num">{fmtFixed(i.value, 1)} {i.unit}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Por pavimento</h3>
      <table className="storeys">
        <thead><tr><th>Pav.</th><th className="num">m³</th><th className="num">kg</th><th className="num">kg/m³</th></tr></thead>
        <tbody>
          {s.byStorey.map((r) => (
            <tr key={r.storey}>
              <td>{r.storey}</td>
              <td className="num">{fmtFixed(r.concreteM3, 2)}</td>
              <td className="num">{fmtFixed(r.steelKg, 0)}</td>
              <td className="num">{r.concreteM3 > 0 ? fmtFixed(r.steelKg / r.concreteM3, 0) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Por tipo de elemento</h3>
      <table className="storeys">
        <thead><tr><th>Tipo</th><th className="num">m³</th><th className="num">kg</th><th className="num">kg/m³</th></tr></thead>
        <tbody>
          {s.byType.map((r) => (
            <tr key={r.type}>
              <td>{r.type}</td>
              <td className="num">{fmtFixed(r.concreteM3, 2)}</td>
              <td className="num">{fmtFixed(r.steelKg, 0)}</td>
              <td className="num">{r.concreteM3 > 0 ? fmtFixed(r.steelKg / r.concreteM3, 0) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Quantitativos lidos de AltoQi_Eberick-Itens_associados (ou Item_N). Clique numa linha para destacar os elementos no 3D.</p>
    </div>
  );
}
