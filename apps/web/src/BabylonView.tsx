import type { ExtractedMesh, IfcViewer } from "@vifc/viewer-core";
import { useEffect, useRef, useState } from "react";
import type { ModelState } from "./App";
import { fmtFixed } from "./format";
import { BabylonStage } from "./babylon-stage";

interface Props {
  viewer: IfcViewer;
  model: ModelState | undefined;
  active: boolean;
}

/**
 * Aba Babylon.js: a mesma renderização do Babylon.js Sandbox (motor Babylon.js 8, materiais PBR,
 * iluminação por ambiente, pipeline padrão com FXAA/ACES/nitidez, SSAO2, sombras e Inspector),
 * aplicada ao modelo IFC. Exporta GLB para abrir no próprio Sandbox (sandbox.babylonjs.com).
 */
export function BabylonView({ viewer, model, active }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<BabylonStage | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [info, setInfo] = useState<{ meshes: number; triangles: number; ms: number } | null>(null);
  const [picked, setPicked] = useState<{ name: string; cls: string } | null>(null);
  const [env, setEnv] = useState<"ceu" | "estudio" | "noite">("ceu");
  const [ssao, setSsao] = useState(true);
  const [shadows, setShadows] = useState(true);
  const [wire, setWire] = useState(false);
  const [fps, setFps] = useState(0);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const stage = new BabylonStage(c, (p) => setPicked(p));
    stageRef.current = stage;
    const t = setInterval(() => setFps(stage.fps), 1000);
    return () => {
      clearInterval(t);
      stage.dispose();
      stageRef.current = null;
    };
  }, []);

  const load = async () => {
    const st = stageRef.current;
    if (!st || !model) return;
    const t0 = performance.now();
    setBusy("Triangulando o modelo com o web-ifc…");
    try {
      const sceneData = await viewer.extractMeshes(model.file, {
        onProgress: (d, t) => setBusy(`Triangulando: ${d} de ${t} elementos…`),
      });
      setBusy("Montando a cena Babylon.js…");
      await new Promise((r) => setTimeout(r, 0));
      const meshes: ExtractedMesh[] = sceneData.meshes.filter((m) => m.ifcClass !== "IFCOPENINGELEMENT" && m.ifcClass !== "IFCSPACE");
      st.load(meshes);
      setInfo({ meshes: new Set(meshes.map((m) => m.expressID)).size, triangles: sceneData.triangles, ms: performance.now() - t0 });
      setLoaded(model.id);
    } catch (e) {
      setBusy(`Falha: ${String(e)}`);
      return;
    }
    setBusy("");
  };

  useEffect(() => stageRef.current?.setActive(active), [active]);
  useEffect(() => stageRef.current?.setEnvironment(env), [env, loaded]);
  useEffect(() => stageRef.current?.setSSAO(ssao), [ssao, loaded]);
  useEffect(() => stageRef.current?.setShadows(shadows), [shadows, loaded]);
  useEffect(() => stageRef.current?.setWireframe(wire), [wire, loaded]);

  return (
    <div className="studio">
      <canvas ref={canvasRef} className="babylon-canvas" />
      {!model && <div className="studio-empty">Abra um modelo IFC.</div>}
      {model && loaded !== model.id && (
        <div className="studio-empty">
          <div>
            <h2>Babylon.js</h2>
            <p className="muted">Renderização com o motor do Babylon.js Sandbox: materiais PBR, iluminação de ambiente, oclusão (SSAO2), sombras suaves, tone mapping ACES e o Inspector do Babylon.</p>
            <button className="button" disabled={!!busy} onClick={() => void load()}>{busy || `Renderizar ${model.name} no Babylon.js`}</button>
          </div>
        </div>
      )}
      {model && loaded === model.id && (
        <div className="bjs-bar">
          <select value={env} onChange={(e) => setEnv(e.target.value as typeof env)} title="Ambiente">
            <option value="ceu">Céu</option>
            <option value="estudio">Estúdio</option>
            <option value="noite">Noite</option>
          </select>
          <label><input type="checkbox" checked={ssao} onChange={(e) => setSsao(e.target.checked)} /> SSAO</label>
          <label><input type="checkbox" checked={shadows} onChange={(e) => setShadows(e.target.checked)} /> Sombras</label>
          <label><input type="checkbox" checked={wire} onChange={(e) => setWire(e.target.checked)} /> Arame</label>
          <button onClick={() => stageRef.current?.frame()}>Enquadrar</button>
          <button onClick={() => stageRef.current?.screenshot(`${model.name} - Babylon.png`)}>Captura</button>
          <button onClick={() => void stageRef.current?.exportGlb(model.name)} title="Abra o arquivo no Babylon.js Sandbox (sandbox.babylonjs.com)">Exportar GLB</button>
          <button onClick={() => void stageRef.current?.toggleInspector()}>Inspector</button>
          <span className="spacer" />
          {info && <span className="muted small">{info.meshes.toLocaleString("pt-BR")} elementos · {Math.round(info.triangles).toLocaleString("pt-BR")} triângulos · {fmtFixed(info.ms / 1000, 1)} s · {fps} fps</span>}
        </div>
      )}
      {picked && (
        <aside className="studio-card">
          <h3>{picked.name}</h3>
          <p className="muted">{picked.cls.replace(/^IFC/, "")}</p>
          <button className="link" onClick={() => { stageRef.current?.clearPick(); setPicked(null); }}>Fechar</button>
        </aside>
      )}
      {busy && loaded === model?.id && <div className="studio-busy">{busy}</div>}
    </div>
  );
}
