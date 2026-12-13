import { SERIES_DARK, OTHER_COLOR, bendingSchedule, diameterMmOf, massKg, roleFamily, type IfcViewer, type RebarRecord } from "@vifc/viewer-core";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { ModelState } from "./App";
import { getAnalysis, type Analysis } from "./analysis";
import { downloadText } from "./download";
import { fmtFixed } from "./format";
import { RebarScene, type CutAxis } from "./rebar-scene";

interface Props {
  viewer: IfcViewer;
  model: ModelState | undefined;
}

type ColorMode = "aco" | "bitola" | "funcao" | "hospedeiro" | "pavimento" | "origem";

const HOST_CLASSES = ["IFCBEAM", "IFCCOLUMN", "IFCSLAB", "IFCWALL", "IFCWALLSTANDARDCASE", "IFCFOOTING", "IFCPILE", "IFCMEMBER", "IFCPLATE", "IFCSTAIRFLIGHT", "IFCRAMPFLIGHT", "IFCROOF"];
const REINF_CLASSES = ["IFCREINFORCINGBAR", "IFCREINFORCINGMESH", "IFCTENDON", "IFCTENDONANCHOR"];

const hex = (c: string): [number, number, number] => {
  const col = new THREE.Color(c).convertSRGBToLinear();
  return [col.r, col.g, col.b];
};
const STEEL: [number, number, number] = hex("#a7adb3");
const palette = (i: number) => SERIES_DARK[i % SERIES_DARK.length] ?? OTHER_COLOR;
// Cores por diâmetro comercial (estáveis entre projetos).
const DIAMETER_COLORS: Record<string, string> = {
  "4.2": "#9887ef", "5": "#338ced", "6.3": "#00a888", "8": "#0aac23", "10": "#d28e05", "12.5": "#e76624", "16": "#e24d8b", "20": "#eb6263", "25": "#b85bd6", "32": "#5bc0de",
};

export function RebarStudio({ viewer, model }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<RebarScene | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [a, setA] = useState<Analysis | null>(null);
  const [mode, setMode] = useState<ColorMode>("bitola");
  const [hostOpacity, setHostOpacity] = useState(0.14);
  const [edges, setEdges] = useState(true);
  const [ao, setAo] = useState(true);
  const [cut, setCut] = useState<CutAxis>("none");
  const [cutT, setCutT] = useState(0.5);
  const [flip, setFlip] = useState(false);
  const [hiddenD, setHiddenD] = useState<Set<number | null>>(new Set());
  const [storey, setStorey] = useState<string>("");
  const [hostFocus, setHostFocus] = useState<string | null>(null);
  const [picked, setPicked] = useState<RebarRecord | null>(null);
  const [measure, setMeasure] = useState(false);
  const [measurePts, setMeasurePts] = useState<THREE.Vector3[]>([]);
  const [measures, setMeasures] = useState<Array<{ a: THREE.Vector3; b: THREE.Vector3; d: number }>>([]);
  const [, setTick] = useState(0);
  const [segments, setSegments] = useState(24);

  const byGuid = useMemo(() => new Map((a?.rebars ?? []).map((r) => [r.guid ?? String(r.localId), r])), [a]);
  const diameters = useMemo(() => {
    const m = new Map<number | null, { count: number; kg: number }>();
    for (const r of a?.rebars ?? []) {
      const d = diameterMmOf(r);
      const g = m.get(d) ?? { count: 0, kg: 0 };
      g.count++;
      g.kg += massKg(r, 7850);
      m.set(d, g);
    }
    return [...m.entries()].sort((x, y) => (x[0] ?? 999) - (y[0] ?? 999));
  }, [a]);
  const storeys = useMemo(() => [...new Set((a?.rebars ?? []).map((r) => r.storey ?? "(sem pavimento)"))].sort((x, y) => x.localeCompare(y, "pt-BR", { numeric: true })), [a]);

  // Cena: criada uma vez.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const sc = new RebarScene(el);
    sceneRef.current = sc;
    const onTick = () => setTick((t) => t + 1);
    sc.controls.addEventListener("change", onTick);
    return () => {
      sc.controls.removeEventListener("change", onTick);
      sc.dispose();
      sceneRef.current = null;
    };
  }, []);

  const load = async (segs = segments) => {
    const sc = sceneRef.current;
    if (!model || !sc) return;
    setBusy("Analisando armaduras…");
    try {
      const an = await getAnalysis(viewer, model, setBusy);
      setA(an);
      if (!an.rebars.length) {
        setBusy("");
        setLoaded(model.id);
        return;
      }
      setBusy(`Gerando a geometria das barras (${segs} segmentos por seção)…`);
      const bars = await viewer.extractMeshes(model.file, { classes: REINF_CLASSES, circleSegments: segs });
      sc.setBars(bars.meshes);
      setBusy("Gerando os elementos hospedeiros…");
      const hosts = await viewer.extractMeshes(model.file, { classes: HOST_CLASSES });
      sc.setHosts(hosts.meshes);
      sc.setHostOpacity(hostOpacity);
      sc.fit();
      setLoaded(model.id);
    } catch (e) {
      setBusy(`Falha: ${String(e)}`);
      return;
    }
    setBusy("");
  };

  // Cores
  useEffect(() => {
    const sc = sceneRef.current;
    if (!sc || !a || loaded !== model?.id) return;
    const idx = new Map<string, number>();
    const keyColor = (k: string) => {
      if (!idx.has(k)) idx.set(k, idx.size);
      return hex(palette(idx.get(k)!));
    };
    sc.colorBars((key) => {
      const r = byGuid.get(key);
      if (!r) return STEEL;
      switch (mode) {
        case "aco":
          return STEEL;
        case "bitola": {
          const d = diameterMmOf(r);
          return hex(DIAMETER_COLORS[String(d)] ?? palette(Math.round((d ?? 0) * 10)));
        }
        case "funcao":
          return keyColor(roleFamily(r.role ?? null));
        case "hospedeiro":
          return keyColor(r.hostLabel ?? "?");
        case "pavimento":
          return keyColor(r.storey ?? "?");
        case "origem":
          return hex(r.lengthSource?.startsWith("diretriz") ? "#00a888" : r.lengthSource?.startsWith("atributo") ? "#338ced" : r.lengthSource === "não informado" ? "#eb6263" : "#d28e05");
      }
    });
    if (mode === "aco") sc.setSteelLook(0.92, 0.28);
    else sc.setSteelLook(0.55, 0.38);
  }, [mode, a, loaded, byGuid, model?.id]);

  // Filtros
  useEffect(() => {
    const sc = sceneRef.current;
    if (!sc || !a || loaded !== model?.id) return;
    const ok = (key: string) => {
      const r = byGuid.get(key);
      if (!r) return true;
      if (hiddenD.has(diameterMmOf(r))) return false;
      if (storey && (r.storey ?? "(sem pavimento)") !== storey) return false;
      if (hostFocus && r.hostGuid !== hostFocus) return false;
      return true;
    };
    sc.filterBars(ok);
    if (hostFocus) sc.filterHosts((k) => k === hostFocus);
    else if (storey) {
      const hostSet = new Set(a.rebars.filter((r) => (r.storey ?? "(sem pavimento)") === storey && r.hostGuid).map((r) => r.hostGuid!));
      sc.filterHosts((k) => hostSet.has(k));
    } else sc.filterHosts(() => true);
  }, [hiddenD, storey, hostFocus, a, loaded, byGuid, model?.id]);

  useEffect(() => sceneRef.current?.setHostOpacity(hostOpacity), [hostOpacity, loaded]);
  useEffect(() => sceneRef.current?.setHostEdges(edges), [edges, loaded]);
  useEffect(() => sceneRef.current?.setAO(ao), [ao]);
  useEffect(() => sceneRef.current?.setCut(cut, cutT, flip), [cut, cutT, flip, loaded]);
  useEffect(() => sceneRef.current?.highlightBar(picked?.guid ?? null), [picked]);

  const onClick = (ev: React.MouseEvent) => {
    const sc = sceneRef.current;
    if (!sc || !a) return;
    const hit = sc.pick(ev.clientX, ev.clientY);
    if (measure || ev.shiftKey) {
      if (!hit.point) return;
      const pts = [...measurePts, hit.point];
      if (pts.length === 2) {
        sc.addMeasure(pts[0]!, pts[1]!);
        setMeasures((m) => [...m, { a: pts[0]!, b: pts[1]!, d: pts[0]!.distanceTo(pts[1]!) }]);
        setMeasurePts([]);
      } else {
        sc.addMeasurePoint(hit.point);
        setMeasurePts(pts);
      }
      return;
    }
    setPicked(hit.key ? byGuid.get(hit.key) ?? null : null);
  };

  const focusHost = (guid: string | null) => {
    setHostFocus(guid);
    setPicked(null);
    const sc = sceneRef.current;
    if (!sc || !a) return;
    requestAnimationFrame(() => {
      const keys = new Set(a.rebars.filter((r) => !guid || r.hostGuid === guid).map((r) => r.guid ?? String(r.localId)));
      sc.fit(guid ? sc.boxOf(keys) : undefined);
    });
  };

  const schedule = useMemo(() => {
    if (!a) return [];
    const list = hostFocus ? a.rebars.filter((r) => r.hostGuid === hostFocus) : picked?.hostGuid ? a.rebars.filter((r) => r.hostGuid === picked.hostGuid) : [];
    return bendingSchedule(list);
  }, [a, hostFocus, picked]);

  const exportSchedule = () => {
    if (!a) return;
    const rows = bendingSchedule(a.rebars);
    const head = "Elemento;Posição;Função;Bitola (mm);Quantidade;Comprimento unitário (m);Comprimento total (m);Massa (kg)";
    const num = (v: number | null, d: number) => (v === null ? "" : v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }));
    const body = rows.map((r) => [`"${r.host}"`, r.position, `"${r.role ?? ""}"`, num(r.diameterMm, 1), r.quantity, num(r.unitLengthM, 2), num(r.totalLengthM, 2), num(r.massKg, 2)].join(";"));
    downloadText(`${model?.name ?? "modelo"} - Tabela de aço.csv`, "﻿" + [head, ...body].join("\r\n"), "text/csv");
  };

  const shot = () => {
    const url = sceneRef.current?.screenshot();
    if (!url) return;
    const link = Object.assign(document.createElement("a"), { href: url, download: `${model?.name ?? "armaduras"} - Armaduras 3D.png` });
    link.click();
  };

  const s = a?.rebarSummary;
  const sc = sceneRef.current;
  const hostName = (guid: string | null) => a?.rebars.find((r) => r.hostGuid === guid)?.hostLabel ?? "—";

  return (
    <div className="studio">
      <div className="studio-view" ref={hostRef} onClick={onClick} />
      {measures.map((m, i) => {
        if (!sc) return null;
        const mid = m.a.clone().add(m.b).multiplyScalar(0.5);
        const p = sc.toScreen(mid);
        return (
          <span key={i} className="measure-label" style={{ left: p.x, top: p.y }}>
            {fmtFixed(m.d * 1000, 1)} mm
          </span>
        );
      })}
      {!model && <div className="studio-empty">Abra um modelo IFC com armaduras.</div>}
      {model && loaded !== model.id && (
        <div className="studio-empty">
          <div>
            <h2>Armaduras 3D</h2>
            <p className="muted">Geometria de alta resolução lida direto do IFC, aço com material físico, oclusão de ambiente, sombras, corte, medição e tabela de aço por elemento.</p>
            <label className="muted small">
              Segmentos por seção da barra{" "}
              <select value={segments} onChange={(e) => setSegments(Number(e.target.value))}>
                <option value={12}>12 (rápido)</option>
                <option value={24}>24 (padrão)</option>
                <option value={36}>36 (máximo detalhe)</option>
              </select>
            </label>
            <br />
            <button className="button" disabled={!!busy} onClick={() => void load()}>
              {busy || `Gerar Armaduras 3D de ${model.name}`}
            </button>
          </div>
        </div>
      )}
      {model && loaded === model.id && a && !a.rebars.length && <div className="studio-empty">Este modelo não contém armaduras 3D (IfcReinforcingBar). No Eberick, marque "Exportar armaduras 3D" no perfil de exportação.</div>}

      {model && loaded === model.id && s && s.count > 0 && (
        <>
          <aside className="studio-panel">
            <div className="mini-tiles">
              <div><b>{s.count.toLocaleString("pt-BR")}</b><span>barras</span></div>
              <div><b>{fmtFixed(s.totalLengthM, 0)}</b><span>m</span></div>
              <div><b>{fmtFixed(s.totalMassKg, 0)}</b><span>kg</span></div>
            </div>
            <label className="row">Cor
              <select value={mode} onChange={(e) => setMode(e.target.value as ColorMode)}>
                <option value="bitola">por bitola</option>
                <option value="aco">aço (realista)</option>
                <option value="funcao">por função</option>
                <option value="hospedeiro">por elemento</option>
                <option value="pavimento">por pavimento</option>
                <option value="origem">origem do comprimento</option>
              </select>
            </label>
            <label className="row">Pavimento
              <select value={storey} onChange={(e) => { setStorey(e.target.value); setHostFocus(null); }}>
                <option value="">todos</option>
                {storeys.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
            <h3>Bitolas</h3>
            <ul className="legend">
              {diameters.map(([d, g]) => (
                <li key={String(d)}>
                  <label>
                    <input type="checkbox" checked={!hiddenD.has(d)} onChange={() => setHiddenD((h) => { const n = new Set(h); if (n.has(d)) n.delete(d); else n.add(d); return n; })} />
                    <span className="sw" style={{ background: DIAMETER_COLORS[String(d)] ?? palette(Math.round((d ?? 0) * 10)) }} />
                    ø {d === null ? "?" : fmtFixed(d, 1)} <small className="muted">{g.count} · {fmtFixed(g.kg, 0)} kg</small>
                  </label>
                </li>
              ))}
            </ul>
            <h3>Concreto</h3>
            <label className="row">Opacidade <input type="range" min={0} max={1} step={0.02} value={hostOpacity} onChange={(e) => setHostOpacity(Number(e.target.value))} /></label>
            <label className="row"><input type="checkbox" checked={edges} onChange={(e) => setEdges(e.target.checked)} /> Arestas</label>
            <h3>Corte</h3>
            <label className="row">
              <select value={cut} onChange={(e) => setCut(e.target.value as CutAxis)}>
                <option value="none">sem corte</option>
                <option value="y">horizontal (altura)</option>
                <option value="x">vertical X</option>
                <option value="z">vertical Z</option>
              </select>
              <input type="checkbox" title="Inverter lado" checked={flip} onChange={(e) => setFlip(e.target.checked)} />
            </label>
            {cut !== "none" && <input className="wide" type="range" min={0} max={1} step={0.002} value={cutT} onChange={(e) => setCutT(Number(e.target.value))} />}
            <h3>Visual</h3>
            <label className="row"><input type="checkbox" checked={ao} onChange={(e) => setAo(e.target.checked)} /> Oclusão de ambiente (GTAO)</label>
            <div className="actions wrap">
              <button className="link" onClick={() => focusHost(null)}>Enquadrar tudo</button>
              <button className={`link${measure ? " on" : ""}`} onClick={() => { setMeasure(!measure); setMeasurePts([]); }}>{measure ? "Medindo…" : "Medir"}</button>
              {measures.length > 0 && <button className="link" onClick={() => { sc?.clearMeasures(); setMeasures([]); }}>Limpar medidas</button>}
              <button className="link" onClick={shot}>Captura PNG</button>
              <button className="link" onClick={exportSchedule}>Tabela de aço (CSV)</button>
              <button className="link" onClick={() => { const n = segments === 36 ? 24 : 36; setSegments(n); void load(n); }} title="Regera as barras com outra resolução">Resolução: {segments}</button>
            </div>
            <p className="muted small">{sc ? `${Math.round(sc.triangleCount).toLocaleString("pt-BR")} triângulos de aço visíveis.` : ""} Shift+clique mede sem ativar o modo.</p>
          </aside>

          {(picked || hostFocus) && (
            <aside className="studio-card">
              {picked && (
                <>
                  <h3>{picked.role ? `${picked.role}` : picked.designation}</h3>
                  <table className="storeys kv">
                    <tbody>
                      <tr><th>Bitola</th><td>{diameterMmOf(picked) === null ? "—" : `ø ${fmtFixed(diameterMmOf(picked)!, 1)} mm`}</td></tr>
                      <tr><th>Comprimento</th><td>{picked.lengthM === null ? "—" : `${fmtFixed(picked.lengthM, 3)} m`}</td></tr>
                      <tr><th>Massa</th><td>{fmtFixed(massKg(picked, 7850), 3)} kg</td></tr>
                      <tr><th>Elemento</th><td>{picked.hostLabel ?? "—"}</td></tr>
                      <tr><th>Pavimento</th><td>{picked.storey ?? "—"}</td></tr>
                      <tr><th>Tipo</th><td>{picked.kind ?? "barra"}</td></tr>
                    </tbody>
                  </table>
                  <p className="muted small">Ø: {picked.radiusSource}. L: {picked.lengthSource}. Elemento: {picked.hostSource ?? "—"}.</p>
                  <div className="actions">
                    {picked.hostGuid && <button className="link" onClick={() => focusHost(picked.hostGuid!)}>Isolar elemento</button>}
                    <button className="link" onClick={() => setPicked(null)}>Fechar</button>
                  </div>
                </>
              )}
              {schedule.length > 0 && (
                <>
                  <h3>Tabela de aço · {hostFocus ? hostName(hostFocus) : picked?.hostLabel}</h3>
                  <table className="storeys">
                    <thead><tr><th>N</th><th className="num">ø</th><th className="num">Qtd</th><th className="num">C (m)</th><th className="num">kg</th></tr></thead>
                    <tbody>
                      {schedule.map((r) => (
                        <tr key={r.position} title={r.role ?? ""}>
                          <td>{r.position}</td>
                          <td className="num">{r.diameterMm === null ? "—" : fmtFixed(r.diameterMm, 1)}</td>
                          <td className="num">{r.quantity}</td>
                          <td className="num">{r.unitLengthM === null ? "—" : fmtFixed(r.unitLengthM, 2)}</td>
                          <td className="num">{fmtFixed(r.massKg, 2)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr><th colSpan={4}>Total</th><th className="num">{fmtFixed(schedule.reduce((x, r) => x + r.massKg, 0), 2)}</th></tr></tfoot>
                  </table>
                  {hostFocus && <button className="link" onClick={() => focusHost(null)}>Voltar ao modelo inteiro</button>}
                </>
              )}
            </aside>
          )}
          {busy && <div className="studio-busy">{busy}</div>}
        </>
      )}
    </div>
  );
}
