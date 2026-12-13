import fragmentsWorkerUrl from "@thatopen/fragments/worker?url";
import {
  IfcViewer,
  OpfsModelCache,
  categoriesFromTree,
  descendantIds,
  findNode,
  type CategoryGroup,
  scanIfcBlob,
  type IfcTextScan,
  type ProjectUnits,
  type StoreyRow,
  type ElementProperties,
  type LoadedModel,
  type Selection,
  type SpatialNode,
} from "@vifc/viewer-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { ClassesPanel } from "./ClassesPanel";
import { ReportView } from "./ReportView";
import { StoreysPanel } from "./StoreysPanel";
import { RebarPanel } from "./RebarPanel";
import { TracePanel } from "./TracePanel";
import { EberickPanel } from "./EberickPanel";
import { RebarStudio } from "./RebarStudio";
import { BabylonView } from "./BabylonView";
import { forgetAnalysis } from "./analysis";
import { PropertiesPanel } from "./PropertiesPanel";
import { SearchPanel } from "./SearchPanel";
import { SpatialTree } from "./SpatialTree";
import { downloadText } from "./download";
import { fmtNumber } from "./format";

type Status = { kind: "idle" | "loading" | "ready" | "error"; text: string };
type Tab = "estrutura" | "classes" | "pavimentos" | "armaduras" | "eberick";
type View = "modelo" | "armaduras3d" | "babylon";

export interface ModelState extends LoadedModel {
  tree: SpatialNode[];
  categories: CategoryGroup[];
  visible: boolean;
  hidden: Set<string>;
  units: ProjectUnits;
  storeys: StoreyRow[];
  /** O arquivo original (lido de novo só para análises que precisam do IFC bruto). */
  file: File;
  /** Leitura textual: cabeçalho, aplicativo, unidade atribuída e coerência do esquema. */
  scan: IfcTextScan | null;
}

const cache = new OpfsModelCache();

export function App() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<IfcViewer | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle", text: "Iniciando motor 3D…" });
  const [models, setModels] = useState<ModelState[]>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [props, setProps] = useState<ElementProperties | null>(null);
  const [tab, setTab] = useState<Tab>("estrutura");
  const [query, setQuery] = useState("");
  const [showReport, setShowReport] = useState(false);
  const [selCount, setSelCount] = useState(0);
  const [view, setView] = useState<View>("modelo");

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const viewer = new IfcViewer();
    let disposed = false;
    viewer
      .init(el, { fragmentsWorkerUrl, wasmPath: new URL("./wasm/", document.baseURI).href })
      .then(() => {
        if (disposed) return;
        viewerRef.current = viewer;
        (window as unknown as { vifc: IfcViewer }).vifc = viewer; // diagnóstico
        setStatus({ kind: "idle", text: "Abra um arquivo .ifc para começar." });
      })
      .catch((e: unknown) => setStatus({ kind: "error", text: `Falha ao iniciar: ${String(e)}` }));
    const off = viewer.onSelect((s) => {
      setSelection(s);
      setSelCount(viewer.selectionCount);
    });
    return () => {
      disposed = true;
      off();
      viewer.dispose();
      viewerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !selection) return setProps(null);
    let stale = false;
    viewer.getProperties(selection.modelId, selection.localId).then((p) => !stale && setProps(p));
    return () => {
      stale = true;
    };
  }, [selection]);

  const [activeId, setActiveId] = useState<string | null>(null);
  const activeModel = models.find((m) => m.id === (activeId ?? selection?.modelId)) ?? models.at(-1);

  const patchModel = (id: string, patch: (m: ModelState) => Partial<ModelState>) =>
    setModels((list) => list.map((m) => (m.id === id ? { ...m, ...patch(m) } : m)));

  const openFiles = useCallback(async (files: Iterable<File>) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    for (const file of files) {
      if (!/\.ifc$/i.test(file.name)) {
        setStatus({ kind: "error", text: `${file.name} não é um arquivo .ifc` });
        continue;
      }
      setStatus({ kind: "loading", text: `Abrindo ${file.name}…` });
      try {
        const scanP = scanIfcBlob(file).catch(() => null);
        const model = await viewer.openIfcFile(file, cache);
        const tree = await viewer.getSpatialTree(model.id);
        const scan = await scanP;
        let units = await viewer.getUnits(model.id);
        // O Eberick declara cm e m; vale a unidade ATRIBUÍDA ao projeto (IfcUnitAssignment).
        if (scan?.units.lengthToSI && scan.units.lengthToSI !== units.length.toSI)
          units = { ...units, length: { toSI: scan.units.lengthToSI, label: scan.units.lengthLabel ?? units.length.label } };
        const storeys = await viewer.getStoreys(model.id, tree, units);
        setModels((m) => [...m, { ...model, tree, categories: categoriesFromTree(tree), visible: true, hidden: new Set(), units, storeys, file, scan }]);
        const mb = fmtNumber(file.size / 1024 / 1024, 1);
        const how = model.fromCache ? "do cache local" : "convertido";
        const warn = scan?.schema.warnings.length ? ` · Atenção: ${scan.schema.warnings[0]}` : "";
        const origin = scan?.application.name ? ` · ${scan.application.name}${scan.application.version ? ` ${scan.application.version}` : ""}` : "";
        setStatus({ kind: warn ? "error" : "ready", text: `${file.name}: ${mb} MB, ${how} em ${fmtNumber(model.loadMs / 1000, 1)} s${origin}${warn}` });
      } catch (e) {
        setStatus({ kind: "error", text: `Não foi possível abrir ${file.name}: ${String(e)}` });
      }
    }
  }, []);

  const selectAndFocus = (modelId: string, localId: number) => {
    const v = viewerRef.current;
    if (!v) return;
    void v.select({ modelId, localId });
    void v.focus(modelId, [localId]);
  };

  const isolateStorey = (m: ModelState, storeyId: number) => {
    const v = viewerRef.current;
    const node = findNode(m.tree, storeyId);
    if (!v || !node) return;
    const ids = descendantIds(node);
    void v.isolate(m.id, ids).then(() => v.focus(m.id, ids));
    const s = m.storeys.find((x) => x.localId === storeyId);
    setStatus({ kind: "ready", text: `Pavimento isolado: ${s?.name ?? storeyId} (${ids.length} elementos). Use "Mostrar tudo" para voltar.` });
  };

  const toggleModel = (m: ModelState) => {
    void viewerRef.current?.setModelVisible(m.id, !m.visible);
    patchModel(m.id, () => ({ visible: !m.visible, hidden: new Set() }));
  };

  const removeModel = async (m: ModelState) => {
    await viewerRef.current?.removeModel(m.id);
    forgetAnalysis(m.id);
    setModels((list) => list.filter((x) => x.id !== m.id));
  };

  const toggleCategory = (m: ModelState, g: CategoryGroup) => {
    const hide = !m.hidden.has(g.category);
    void viewerRef.current?.setItemsVisible(m.id, g.localIds, !hide);
    patchModel(m.id, (cur) => {
      const hidden = new Set(cur.hidden);
      if (hide) hidden.add(g.category);
      else hidden.delete(g.category);
      return { hidden };
    });
  };

  const exportCategory = async (m: ModelState, g: CategoryGroup) => {
    const v = viewerRef.current;
    if (!v) return;
    setStatus({ kind: "loading", text: `Exportando ${g.category}…` });
    const csv = await v.exportPropertiesCsv(m.id, g.localIds, (done) =>
      setStatus({ kind: "loading", text: `Exportando ${g.category}: ${done} de ${g.localIds.length}…` }),
    );
    downloadText(`${m.name} - ${g.category.replace(/^IFC/, "")}.csv`, csv, "text/csv");
    setStatus({ kind: "ready", text: `${g.localIds.length} elementos de ${g.category} exportados.` });
  };

  return (
    <div className="app">
      <header className="toolbar">
        <strong>Visualizador IFC</strong>
        <label className="button">
          Abrir IFC
          <input
            type="file"
            accept=".ifc"
            multiple
            hidden
            onChange={(e) => {
              const fs = e.target.files;
              if (fs) void openFiles([...fs]);
              e.target.value = "";
            }}
          />
        </label>
        <span className={`status ${status.kind}`}>{status.text}</span>
        <button className="button secondary" disabled={models.length === 0} onClick={() => setShowReport(true)}>
          Relatórios
        </button>
        <button
          className="link"
          onClick={() => {
            void viewerRef.current?.showAll();
            setModels((list) => list.map((m) => ({ ...m, visible: true, hidden: new Set() })));
            setStatus({ kind: "idle", text: "Todos os elementos visíveis." });
          }}
        >
          Mostrar tudo
        </button>
        <button className="link" onClick={() => void cache.clear().then(() => setStatus({ kind: "idle", text: "Cache local limpo." }))}>
          Limpar cache
        </button>
        <span className="hint">Clique seleciona · Ctrl+clique soma · Esc limpa</span>
      </header>

      <aside className="panel left">
        <input className="search" type="search" placeholder="Buscar por nome ou classe…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query.trim() ? (
          <SearchPanel models={models} query={query} onPick={selectAndFocus} />
        ) : (
          <>
            <nav className="tabs">
              <button className={tab === "estrutura" ? "active" : ""} onClick={() => setTab("estrutura")}>Estrutura</button>
              <button className={tab === "classes" ? "active" : ""} onClick={() => setTab("classes")}>Classes</button>
              <button className={tab === "pavimentos" ? "active" : ""} onClick={() => setTab("pavimentos")}>Pavimentos</button>
              <button className={tab === "armaduras" ? "active" : ""} onClick={() => setTab("armaduras")}>Armaduras</button>
              <button className={tab === "eberick" ? "active" : ""} onClick={() => setTab("eberick")}>Eberick</button>
            </nav>
            {models.length === 0 && <p className="muted">Nenhum modelo carregado. Arraste um ou mais arquivos .ifc para a área 3D.</p>}
            {models.map((m) => (
              <section key={m.id} className={`model${m.visible ? "" : " off"}`}>
                <header className="model-head">
                  <input type="checkbox" checked={m.visible} onChange={() => toggleModel(m)} title="Mostrar/ocultar modelo" />
                  <strong title={m.name}>{m.name}</strong>
                  {m.fromCache && <span className="badge" title="Aberto a partir do cache local">cache</span>}
                  <button className="link" onClick={() => void removeModel(m)} title="Fechar modelo">✕</button>
                </header>
                {tab === "estrutura" ? (
                  <SpatialTree
                    roots={m.tree}
                    storeys={m.storeys}
                    selectedId={selection?.modelId === m.id ? selection.localId : null}
                    onSelect={(localId) => selectAndFocus(m.id, localId)}
                  />
                ) : tab === "classes" ? (
                  <ClassesPanel model={m} onToggle={(g) => toggleCategory(m, g)} onExport={(g) => void exportCategory(m, g)} />
                ) : tab === "pavimentos" ? (
                  <StoreysPanel model={m} onPick={(id) => isolateStorey(m, id)} />
                ) : !viewerRef.current ? null : tab === "armaduras" ? (
                  <RebarPanel viewer={viewerRef.current} model={m} onStatus={(text) => setStatus({ kind: "ready", text })} />
                ) : (
                  <EberickPanel viewer={viewerRef.current} model={m} onStatus={(text) => setStatus({ kind: "ready", text })} />
                )}
              </section>
            ))}
          </>
        )}
      </aside>

      <main
        className="viewport"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void openFiles([...e.dataTransfer.files]);
        }}
      >
        <div className="view-layer" ref={viewportRef} />
        {viewerRef.current && (
          <div className="view-layer" style={{ display: view === "armaduras3d" ? "block" : "none" }}>
            <RebarStudio viewer={viewerRef.current} model={activeModel} />
          </div>
        )}
        {viewerRef.current && (
          <div className="view-layer" style={{ display: view === "babylon" ? "block" : "none" }}>
            <BabylonView viewer={viewerRef.current} model={activeModel} active={view === "babylon"} />
          </div>
        )}
        <nav className="view-tabs">
          <button className={view === "modelo" ? "active" : ""} onClick={() => setView("modelo")}>Modelo 3D</button>
          <button className={view === "armaduras3d" ? "active" : ""} onClick={() => setView("armaduras3d")}>Armaduras 3D</button>
          <button className={view === "babylon" ? "active" : ""} onClick={() => setView("babylon")}>Babylon.js</button>
          {view !== "modelo" && models.length > 1 && (
            <select value={activeModel?.id ?? ""} onChange={(e) => setActiveId(e.target.value)}>
              {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          )}
        </nav>
      </main>

      <aside className="panel right">
        <h2>Propriedades{selCount > 1 ? ` · ${selCount} selecionados` : ""}</h2>
        <PropertiesPanel
          props={props}
          onIsolate={selection ? () => void viewerRef.current?.isolate(selection.modelId, [selection.localId]) : undefined}
          onExport={
            props && selection
              ? async () => {
                  const csv = await viewerRef.current!.exportPropertiesCsv(selection.modelId, [selection.localId]);
                  downloadText(`${props.name ?? props.guid ?? "elemento"}.csv`, csv, "text/csv");
                }
              : undefined
          }
        />
        {viewerRef.current && <TracePanel viewer={viewerRef.current} model={models.find((x) => x.id === selection?.modelId)} selection={selection} />}
      </aside>
      {showReport && viewerRef.current && <ReportView viewer={viewerRef.current} models={models} onClose={() => setShowReport(false)} />}
    </div>
  );
}
