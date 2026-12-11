import fragmentsWorkerUrl from "@thatopen/fragments/worker?url";
import {
  IfcViewer,
  type ElementProperties,
  type LoadedModel,
  type Selection,
  type SpatialNode,
} from "@vifc/viewer-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { PropertiesPanel } from "./PropertiesPanel";
import { SpatialTree } from "./SpatialTree";

type Status = { kind: "idle" | "loading" | "ready" | "error"; text: string };

export function App() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<IfcViewer | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle", text: "Iniciando motor 3D…" });
  const [models, setModels] = useState<Array<LoadedModel & { tree: SpatialNode[] }>>([]);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [props, setProps] = useState<ElementProperties | null>(null);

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
        setStatus({ kind: "idle", text: "Abra um arquivo .ifc para começar." });
      })
      .catch((e: unknown) => setStatus({ kind: "error", text: `Falha ao iniciar: ${String(e)}` }));
    const off = viewer.onSelect(setSelection);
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

  const openFile = useCallback(async (file: File) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    setStatus({ kind: "loading", text: `Convertendo ${file.name}…` });
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const model = await viewer.loadIfc(bytes, file.name.replace(/\.ifc$/i, ""));
      const tree = await viewer.getSpatialTree(model.id);
      setModels((m) => [...m, { ...model, tree }]);
      const mb = (file.size / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 });
      setStatus({ kind: "ready", text: `${file.name}: ${mb} MB em ${(model.loadMs / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s` });
    } catch (e) {
      setStatus({ kind: "error", text: `Não foi possível abrir ${file.name}: ${String(e)}` });
    }
  }, []);

  return (
    <div className="app">
      <header className="toolbar">
        <strong>Visualizador IFC</strong>
        <label className="button">
          Abrir IFC
          <input
            type="file"
            accept=".ifc"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void openFile(f);
              e.target.value = "";
            }}
          />
        </label>
        <span className={`status ${status.kind}`}>{status.text}</span>
        <span className="hint">Duplo clique seleciona um elemento</span>
      </header>
      <aside className="panel left">
        <h2>Estrutura espacial</h2>
        {models.length === 0 && <p className="muted">Nenhum modelo carregado.</p>}
        {models.map((m) => (
          <SpatialTree
            key={m.id}
            title={m.name}
            roots={m.tree}
            selectedId={selection?.modelId === m.id ? selection.localId : null}
            onSelect={(localId) => void viewerRef.current?.select({ modelId: m.id, localId })}
          />
        ))}
      </aside>
      <main
        className="viewport"
        ref={viewportRef}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) void openFile(f);
        }}
      />
      <aside className="panel right">
        <h2>Propriedades</h2>
        <PropertiesPanel props={props} />
      </aside>
    </div>
  );
}
