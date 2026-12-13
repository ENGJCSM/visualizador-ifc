import { OTHER_COLOR, SERIES_DARK, type IfcViewer, type RebarGroup } from "@vifc/viewer-core";
import { useState } from "react";
import type { ModelState } from "./App";
import { getAnalysis, type Analysis } from "./analysis";
import { fmtFixed } from "./format";

interface Props {
  viewer: IfcViewer;
  model: ModelState;
  onStatus: (text: string) => void;
}

export function RebarPanel({ viewer, model, onStatus }: Props) {
  const [a, setA] = useState<Analysis | null>(null);
  const [busy, setBusy] = useState("");
  const total = model.categories.find((c) => c.category === "IFCREINFORCINGBAR")?.localIds.length ?? 0;

  if (total === 0) return <p className="muted">Este modelo não contém armaduras (IfcReinforcingBar).</p>;

  const run = async () => {
    setBusy("Iniciando…");
    try {
      setA(await getAnalysis(viewer, model, setBusy));
    } catch (e) {
      onStatus(`Falha na análise de armaduras: ${String(e)}`);
    }
    setBusy("");
  };

  if (!a) {
    return (
      <div className="rebar">
        <p>{total} barras de armadura no modelo.</p>
        <button className="button" disabled={!!busy} onClick={() => void run()}>
          {busy ? busy : "Analisar armaduras"}
        </button>
      </div>
    );
  }

  const s = a.rebarSummary;
  const color = (i: number) => SERIES_DARK[i] ?? OTHER_COLOR;
  const showByDesignation = async (only?: RebarGroup) => {
    const groups = only ? [only] : s.byDesignation;
    const ids = groups.flatMap((g) => g.localIds);
    await viewer.showAll();
    await viewer.isolateMany(model.id, ids);
    await viewer.colorize(model.id, groups.map((g) => ({ localIds: g.localIds, color: color(s.byDesignation.indexOf(g)) })));
    await viewer.focus(model.id, ids);
    onStatus(`${ids.length} barras visíveis${only ? ` (${only.key})` : ""}, coloridas por bitola. Use "Mostrar tudo" para voltar.`);
  };
  const withHosts = async (bars: number[], hostIds: number[], label: string) => {
    await viewer.showAll();
    await viewer.isolateMany(model.id, [...bars, ...hostIds]);
    const barSet = new Set(bars);
    await viewer.colorize(model.id, [
      { localIds: hostIds, color: "#9aa4ae", opacity: 0.18 },
      ...s.byDesignation.map((g, i) => ({ localIds: g.localIds.filter((id) => barSet.has(id)), color: color(i) })).filter((g) => g.localIds.length),
    ]);
    await viewer.focus(model.id, [...bars, ...hostIds]);
    onStatus(label);
  };
  const hostIdsOf = (bars: number[]) => {
    const set = new Set(bars);
    const guids = new Set(a.rebars.filter((r) => set.has(r.localId) && r.hostGuid).map((r) => r.hostGuid!));
    return a.traces.filter((t) => t.guid && guids.has(t.guid)).map((t) => t.localId);
  };
  const allBars = s.byDesignation.flatMap((g) => g.localIds);

  return (
    <div className="rebar">
      <div className="mini-tiles">
        <div><b>{s.count}</b><span>barras</span></div>
        <div><b>{fmtFixed(s.totalLengthM, 1)}</b><span>m</span></div>
        <div><b>{fmtFixed(s.totalMassKg, 1)}</b><span>kg de aço</span></div>
      </div>
      <div className="actions">
        <button className="link" onClick={() => void showByDesignation()}>Ver armaduras por bitola</button>
        <button className="link" onClick={() => void withHosts(allBars, hostIdsOf(allBars), "Armaduras dentro dos elementos hospedeiros (transparentes).")}>Com hospedeiros</button>
      </div>
      <h3>Bitolas</h3>
      <table className="storeys">
        <thead><tr><th>Designação</th><th className="num">Ø mm</th><th className="num">Barras</th><th className="num">kg</th></tr></thead>
        <tbody>
          {s.byDesignation.map((g, i) => (
            <tr key={g.key} onClick={() => void showByDesignation(g)} title="Clique para ver só esta bitola">
              <td><span className="sw" style={{ background: color(i) }} />{g.key}</td>
              <td className="num">{g.diameterMm === null ? "—" : fmtFixed(g.diameterMm, 1)}</td>
              <td className="num">{g.count}</td>
              <td className="num">{fmtFixed(g.massKg, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Por pavimento</h3>
      <table className="storeys">
        <tbody>
          {s.byStorey.map((g) => (
            <tr key={g.key} onClick={() => void withHosts(g.localIds, hostIdsOf(g.localIds), `Armaduras do pavimento ${g.key}.`)}>
              <td>{g.key}</td><td className="num">{g.count}</td><td className="num">{fmtFixed(g.massKg, 1)} kg</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Elementos hospedeiros</h3>
      <table className="storeys">
        <tbody>
          {s.byHost.slice(0, 30).map((g) => (
            <tr key={g.key} onClick={() => void withHosts(g.localIds, hostIdsOf(g.localIds), `${g.count} barras em ${g.key}.`)} title={g.key}>
              <td className="ellipsis">{g.key}</td><td className="num">{g.count}</td><td className="num">{fmtFixed(g.massKg, 1)} kg</td>
            </tr>
          ))}
        </tbody>
      </table>
      {s.byHost.length > 30 && <p className="muted small">Mostrando 30 de {s.byHost.length}. A lista completa está no relatório de armaduras.</p>}
      <p className="muted small">Massa = π·r²·L·7.850 kg/m³, com r da geometria IFC (IfcSweptDiskSolid). Hospedeiro inferido pela geometria (o arquivo não declara essa relação).</p>
    </div>
  );
}
