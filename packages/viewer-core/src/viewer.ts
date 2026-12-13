import * as OBC from "@thatopen/components";
import type * as FRAGS from "@thatopen/fragments";
import * as THREE from "three";
import { flattenItemData, type ElementProperties } from "./properties";
import { collectLocalIds, normalizeSpatialTree, type SpatialNode } from "./spatial";
import { cacheKeyFor, type ModelCache } from "./cache";
import { buildPropertiesTable, toCsv } from "./table";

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

const SELECTION_STYLE: FRAGS.MaterialDefinition = {
  color: new THREE.Color("#ff8a00"),
  renderedFaces: 1 as FRAGS.RenderedFaces, // RenderedFaces.TWO
  opacity: 1,
  transparent: false,
};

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
  private world?: OBC.SimpleWorld<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBC.SimpleRenderer>;
  private fragments!: OBC.FragmentsManager;
  private loader!: OBC.IfcLoader;
  private selection: Selection | null = null;
  private readonly selectListeners = new Set<(s: Selection | null) => void>();

  async init(container: HTMLElement, options: ViewerOptions): Promise<void> {
    const worlds = this.components.get(OBC.Worlds);
    const world = worlds.create<OBC.SimpleScene, OBC.OrthoPerspectiveCamera, OBC.SimpleRenderer>();
    world.scene = new OBC.SimpleScene(this.components);
    world.scene.setup();
    world.scene.three.background = new THREE.Color("#1e2329");
    world.renderer = new OBC.SimpleRenderer(this.components, container);
    world.camera = new OBC.OrthoPerspectiveCamera(this.components);
    await world.camera.controls.setLookAt(20, 20, 20, 0, 0, 0);
    this.components.init();
    this.components.get(OBC.Grids).create(world);
    this.world = world;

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

    container.addEventListener("dblclick", (ev) => void this.pickAt(ev));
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

  /** Propriedades de vários elementos como CSV (Excel em português), em lotes para não travar. */
  async exportPropertiesCsv(modelId: string, localIds: number[], onProgress?: (done: number) => void): Promise<string> {
    const elements: ElementProperties[] = [];
    const BATCH = 500;
    for (let i = 0; i < localIds.length; i += BATCH) {
      const data = await this.requireModel(modelId).getItemsData(localIds.slice(i, i + BATCH), PROPERTY_QUERY);
      for (const d of data) elements.push(flattenItemData(d as Record<string, unknown>));
      onProgress?.(Math.min(i + BATCH, localIds.length));
    }
    return toCsv(buildPropertiesTable(elements));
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

  async select(sel: Selection | null): Promise<void> {
    await this.fragments.resetHighlight();
    this.selection = sel;
    if (sel) await this.fragments.highlight(SELECTION_STYLE, { [sel.modelId]: new Set([sel.localId]) });
    await this.fragments.core.update(true);
    this.selectListeners.forEach((fn) => fn(sel));
  }

  onSelect(fn: (s: Selection | null) => void): () => void {
    this.selectListeners.add(fn);
    return () => this.selectListeners.delete(fn);
  }

  get currentSelection(): Selection | null {
    return this.selection;
  }

  dispose(): void {
    this.selectListeners.clear();
    this.components.dispose();
  }

  private async pickAt(ev: MouseEvent): Promise<void> {
    const world = this.world;
    if (!world) return;
    const dom = world.renderer!.three.domElement;
    const rect = dom.getBoundingClientRect();
    const mouse = new THREE.Vector2(ev.clientX - rect.left, ev.clientY - rect.top);
    const hit = await this.fragments.raycast({ camera: world.camera.three, mouse, dom });
    await this.select(hit ? { modelId: hit.fragments.modelId, localId: hit.localId } : null);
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
