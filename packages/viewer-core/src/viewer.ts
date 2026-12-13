import * as OBC from "@thatopen/components";
import * as OBF from "@thatopen/components-front";
import type * as FRAGS from "@thatopen/fragments";
import * as THREE from "three";
import { flattenItemData, type ElementProperties } from "./properties";
import { collectLocalIds, normalizeSpatialTree, type SpatialNode } from "./spatial";
import { cacheKeyFor, type ModelCache } from "./cache";
import { buildPropertiesTable, toCsv } from "./table";
import { aggregateByClass, buildStoreyTable, parseUnits, type ClassSummary, type ProjectUnits, type StoreyRow } from "./reports";
import { descendantIds } from "./spatial";

export interface ViewerOptions {
  /** URL do worker do Fragments (ex.: `import url from "@thatopen/fragments/worker?url"`). */
  fragmentsWorkerUrl: string;
  /** Pasta onde estão os arquivos .wasm do web-ifc (terminada em "/"). */
  wasmPath: string;
}

export interface Selection {
  modelId: string;
  localId: number;
}

export interface LoadedModel {
  id: string;
  name: string;
  /** Tempo total de abertura, em milissegundos. */
  loadMs: number;
  /** true quando o modelo veio do cache local (sem reconversão do IFC). */
  fromCache: boolean;
}


const SELECT = "select";

const PROPERTY_QUERY: Partial<FRAGS.ItemsDataConfig> = {
  attributesDefault: true,
  relations: {
    IsDefinedBy: { attributes: true, relations: true },
    DefinesOcurrence: { attributes: false, relations: false },
  },
  relationsDefault: { attributes: false, relations: false },
};

/**
 * Fachada única do motor de visualização. A interface (web ou desktop) só conversa com esta
 * classe, nunca com o That Open diretamente: se a biblioteca mudar, ajustamos um único lugar.
 */
export class IfcViewer {
  readonly components = new OBC.Components();
  private world?: OBC.SimpleWorld<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBF.PostproductionRenderer>;
  private fragments!: OBC.FragmentsManager;
  private loader!: OBC.IfcLoader;
  private highlighter!: OBF.Highlighter;
  private selection: Selection | null = null;
  private readonly selectListeners = new Set<(s: Selection | null) => void>();

  async init(container: HTMLElement, options: ViewerOptions): Promise<void> {
    const worlds = this.components.get(OBC.Worlds);
    const world = worlds.create<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBF.PostproductionRenderer>();
    world.scene = new OBC.SimpleScene(this.components);
    world.scene.setup();
    world.scene.three.background = new THREE.Color("#1b2026");
    // Luz de céu/solo: dá leitura de volume às faces sem depender só da luz direcional.
    world.scene.three.add(new THREE.HemisphereLight(0xf2f5ff, 0x3a3328, 0.9));
    world.renderer = new OBF.PostproductionRenderer(this.components, container, { antialias: true, alpha: false });
    const gl = world.renderer.three;
    gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    gl.outputColorSpace = THREE.SRGBColorSpace;
    world.camera = new OBC.OrthoPerspectiveCamera(this.components);
    await world.camera.controls.setLookAt(20, 20, 20, 0, 0, 0);
    this.components.init();
    const grid = this.components.get(OBC.Grids).create(world);
    grid.config.color = new THREE.Color("#3a424c");
    grid.config.primarySize = 1;
    grid.config.secondarySize = 10;
    grid.fade = true;
    this.world = world;

    // Pós-processamento: contornos das arestas, oclusão de ambiente (sombras de contato) e
    // antisserrilhamento. Durante a navegação ele é suspenso para manter a fluidez.
    const pp = world.renderer.postproduction;
    pp.enabled = true;
    pp.style = OBF.PostproductionAspect.COLOR_PEN_SHADOWS;
    pp.smaaEnabled = true;
    pp.outlinesEnabled = true;
    world.renderer.turnOffOnManualMode = true;
    // A grade de referência fica fora dos contornos e da oclusão.
    pp.excludedObjectsEnabled = true;
    pp.excludedObjectsPass.addExcludedMaterial(grid.material);

    this.fragments = this.components.get(OBC.FragmentsManager);
    this.fragments.init(options.fragmentsWorkerUrl);
    world.camera.controls.addEventListener("rest", () => this.fragments.core.update(true));
    this.fragments.list.onItemSet.add(({ value: model }) => {
      model.useCamera(world.camera.three);
      world.scene.three.add(model.object);
      this.fragments.core.update(true);
    });

    this.loader = this.components.get(OBC.IfcLoader);
    await this.loader.setup({
      autoSetWasm: false,
      wasm: { path: options.wasmPath, absolute: true },
    });

    this.setupSelection(world);
  }

  /**
   * Abre um arquivo .ifc. Se houver cache, carrega o .frag já convertido (segundos);
   * caso contrário converte o IFC e grava o resultado no cache para a próxima vez.
   */
  async openIfcFile(file: File, cache?: ModelCache): Promise<LoadedModel> {
    const t0 = performance.now();
    const name = file.name.replace(/\.ifc$/i, "");
    const id = this.uniqueId(name);
    const key = cacheKeyFor(file);
    const cached = cache ? await cache.get(key) : null;
    if (cached) {
      try {
        await this.loadFragments(cached, id);
        return { id, name, loadMs: performance.now() - t0, fromCache: true };
      } catch {
        /* cache corrompido ou de versão antiga: segue para a conversão */
      }
    }
    await this.loadIfc(new Uint8Array(await file.arrayBuffer()), id);
    if (cache) void this.exportFragments(id).then((buf) => cache.put(key, buf));
    return { id, name, loadMs: performance.now() - t0, fromCache: false };
  }

  /** Converte um IFC em Fragments (no worker) e adiciona à cena. */
  async loadIfc(bytes: Uint8Array, modelId: string): Promise<void> {
    const model = await this.loader.load(bytes, true, modelId);
    await this.fitToBox(model.box);
  }

  /** Exporta o modelo já convertido para o formato .frag (cache de reabertura rápida). */
  async exportFragments(modelId: string): Promise<ArrayBuffer> {
    return this.requireModel(modelId).getBuffer(false);
  }

  /** Carrega um .frag previamente exportado. */
  async loadFragments(buffer: ArrayBuffer, modelId: string): Promise<void> {
    const model = await this.fragments.core.load(buffer, { modelId });
    await this.fitToBox(model.box);
  }

  async setModelVisible(modelId: string, visible: boolean): Promise<void> {
    await this.requireModel(modelId).setVisible(undefined, visible);
    await this.fragments.core.update(true);
  }

  async setItemsVisible(modelId: string, localIds: number[], visible: boolean): Promise<void> {
    await this.requireModel(modelId).setVisible(localIds, visible);
    await this.fragments.core.update(true);
  }

  /** Mostra apenas os elementos indicados (útil quando outros elementos os escondem). */
  async isolate(modelId: string, localIds: number[]): Promise<void> {
    await this.components.get(OBC.Hider).isolate({ [modelId]: new Set(localIds) });
    await this.fragments.core.update(true);
  }

  /** Torna todos os elementos de todos os modelos visíveis novamente. */
  async showAll(): Promise<void> {
    await this.components.get(OBC.Hider).set(true);
    await this.fragments.core.update(true);
  }

  async removeModel(modelId: string): Promise<void> {
    if (this.selection?.modelId === modelId) await this.select(null);
    await this.fragments.core.disposeModel(modelId);
    await this.fragments.core.update(true);
  }

  /** Enquadra a câmera nos elementos indicados. */
  async focus(modelId: string, localIds: number[]): Promise<void> {
    if (localIds.length === 0) return;
    await this.fitToBox(await this.requireModel(modelId).getMergedBox(localIds));
  }

  /** Propriedades completas de vários elementos, em lotes (com progresso). */
  async getManyProperties(modelId: string, localIds: number[], onProgress?: (done: number) => void): Promise<ElementProperties[]> {
    const elements: ElementProperties[] = [];
    const BATCH = 500;
    for (let i = 0; i < localIds.length; i += BATCH) {
      const data = await this.requireModel(modelId).getItemsData(localIds.slice(i, i + BATCH), PROPERTY_QUERY);
      for (const d of data) elements.push(flattenItemData(d as Record<string, unknown>));
      onProgress?.(Math.min(i + BATCH, localIds.length));
    }
    return elements;
  }

  /** Unidades de comprimento, área e volume declaradas no IFC. */
  async getUnits(modelId: string): Promise<ProjectUnits> {
    const model = this.requireModel(modelId);
    const found = await model.getItemsOfCategories([/^IFCSIUNIT$/, /^IFCCONVERSIONBASEDUNIT$/]);
    const ids = Object.values(found).flat();
    const data = ids.length ? await model.getItemsData(ids, { attributesDefault: true, relationsDefault: { attributes: false, relations: false } }) : [];
    return parseUnits(data as Record<string, unknown>[]);
  }

  /** Pavimentos com designação, cota, altura piso a piso e número de elementos. */
  async getStoreys(modelId: string, tree: SpatialNode[], units: ProjectUnits): Promise<StoreyRow[]> {
    const model = this.requireModel(modelId);
    const ids = (await model.getItemsOfCategories([/^IFCBUILDINGSTOREY$/])).IFCBUILDINGSTOREY ?? [];
    if (ids.length === 0) return [];
    const data = await model.getItemsData(ids, { attributesDefault: true, relationsDefault: { attributes: false, relations: false } });
    const get = (d: Record<string, unknown>, k: string) => {
      const v = d[k] as { value?: unknown } | undefined;
      return v && typeof v === "object" ? v.value : undefined;
    };
    const counts = new Map<number, number>();
    const walk = (nodes: SpatialNode[]) => {
      for (const node of nodes) {
        if (node.category === "IFCBUILDINGSTOREY" && node.localId !== null) counts.set(node.localId, descendantIds(node).length);
        walk(node.children);
      }
    };
    walk(tree);
    const raw = data.map((d, i) => {
      const r = d as Record<string, unknown>;
      const name = String(get(r, "Name") ?? get(r, "LongName") ?? `Pavimento ${ids[i]}`);
      const long = get(r, "LongName");
      const elev = get(r, "Elevation");
      return {
        localId: ids[i]!,
        name: typeof long === "string" && long && long !== name ? `${name} (${long})` : name,
        elevation: typeof elev === "number" ? elev : null,
      };
    });
    return buildStoreyTable(raw, counts, units.length.toSI);
  }

  /** Quantitativos por classe (volume, área, comprimento) de todos os elementos indicados. */
  async getClassSummary(modelId: string, localIds: number[], units: ProjectUnits, onProgress?: (done: number) => void): Promise<ClassSummary[]> {
    return aggregateByClass(await this.getManyProperties(modelId, localIds, onProgress), units);
  }

  /** Propriedades de vários elementos como CSV (Excel em português), em lotes para não travar. */
  async exportPropertiesCsv(modelId: string, localIds: number[], onProgress?: (done: number) => void): Promise<string> {
    return toCsv(buildPropertiesTable(await this.getManyProperties(modelId, localIds, onProgress)));
  }


  /** Acesso direto ao modelo (diagnóstico e relatórios). */
  model(modelId: string): FRAGS.FragmentsModel {
    return this.requireModel(modelId);
  }

  /** Árvore Projeto → Terreno → Edifício → Pavimento → Elementos, com nomes. */
  async getSpatialTree(modelId: string): Promise<SpatialNode[]> {
    const model = this.requireModel(modelId);
    const raw = await model.getSpatialStructure();
    const ids = collectLocalIds(raw);
    const data = await model.getItemsData(ids, {
      attributesDefault: false,
      attributes: ["Name", "LongName"],
      relationsDefault: { attributes: false, relations: false },
    });
    const names = new Map<number, string>();
    data.forEach((d, i) => {
      const pick = (k: string) => {
        const v = d[k];
        return v && !Array.isArray(v) && typeof v.value === "string" && v.value ? v.value : null;
      };
      const name = pick("LongName") ?? pick("Name");
      if (name && ids[i] !== undefined) names.set(ids[i]!, name);
    });
    return normalizeSpatialTree(raw, names);
  }

  async getProperties(modelId: string, localId: number): Promise<ElementProperties> {
    const [data] = await this.requireModel(modelId).getItemsData([localId], PROPERTY_QUERY);
    return flattenItemData((data ?? {}) as Record<string, unknown>);
  }

  /** Seleciona um elemento por código (árvore, busca). `null` limpa a seleção. */
  async select(sel: Selection | null): Promise<void> {
    if (!sel) {
      await this.highlighter.clear(SELECT);
      return;
    }
    await this.highlighter.highlightByID(SELECT, { [sel.modelId]: new Set([sel.localId]) }, true, false);
  }

  onSelect(fn: (s: Selection | null) => void): () => void {
    this.selectListeners.add(fn);
    return () => this.selectListeners.delete(fn);
  }

  /** Quantidade total de elementos selecionados (Ctrl+clique soma à seleção). */
  get selectionCount(): number {
    return Object.values(this.highlighter.selection[SELECT] ?? {}).reduce((n, ids) => n + ids.size, 0);
  }

  /** Todos os elementos selecionados, por modelo. */
  get selectionMap(): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const [id, ids] of Object.entries(this.highlighter.selection[SELECT] ?? {})) out[id] = [...ids];
    return out;
  }

  get currentSelection(): Selection | null {
    return this.selection;
  }

  dispose(): void {
    this.selectListeners.clear();
    this.components.dispose();
  }

  /**
   * Seleção com as ferramentas de precisão do That Open: o raio parte exatamente do pixel do
   * cursor (com correção de escala da tela), clique simples seleciona, Ctrl+clique acumula,
   * Esc limpa, e um realce suave mostra o elemento sob o cursor antes do clique.
   */
  private setupSelection(world: OBC.World): void {
    const hl = this.components.get(OBF.Highlighter);
    hl.setup({
      world,
      selectName: SELECT,
      selectMaterialDefinition: {
        color: new THREE.Color("#ff8a00"),
        opacity: 1,
        transparent: false,
        renderedFaces: 0 as FRAGS.RenderedFaces,
      },
    });
    hl.multiple = "ctrlKey";
    hl.zoomToSelection = false;
    hl.mouseMoveThreshold = 4; // pixels: arrastar para orbitar não conta como clique
    hl.events[SELECT]!.onHighlight.add((map) => this.emitSelection(map));
    hl.events[SELECT]!.onClear.add(() => this.emitSelection({}));
    this.highlighter = hl;

    const hover = this.components.get(OBF.Hoverer);
    hover.world = world;
    hover.enabled = true;
    hover.material = new THREE.MeshBasicMaterial({ color: 0x4fc3f7, transparent: true, opacity: 0.35, depthTest: false });

    window.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") void hl.clear(SELECT);
    });
  }

  private emitSelection(map: OBC.ModelIdMap): void {
    let sel: Selection | null = null;
    for (const [modelId, ids] of Object.entries(map)) {
      const last = [...ids].at(-1);
      if (last !== undefined) sel = { modelId, localId: last };
    }
    this.selection = sel;
    this.selectListeners.forEach((fn) => fn(sel));
  }

  private async fitToBox(box: THREE.Box3): Promise<void> {
    if (!this.world || box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // Margem para mostrar o elemento com contexto ao redor (mínimo de 3 m).
    sphere.radius = Math.max(sphere.radius * 1.5, 3);
    await this.world.camera.controls.fitToSphere(sphere, true);
  }

  private uniqueId(base: string): string {
    let id = base;
    for (let i = 2; this.fragments.list.has(id); i++) id = `${base} (${i})`;
    return id;
  }

  private requireModel(modelId: string): FRAGS.FragmentsModel {
    const model = this.fragments.list.get(modelId);
    if (!model) throw new Error(`Modelo não encontrado: ${modelId}`);
    return model;
  }
}
