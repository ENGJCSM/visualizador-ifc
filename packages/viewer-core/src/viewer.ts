import * as OBC from "@thatopen/components";
import type * as FRAGS from "@thatopen/fragments";
import * as THREE from "three";
import { flattenItemData, type ElementProperties } from "./properties";
import { collectLocalIds, normalizeSpatialTree, type SpatialNode } from "./spatial";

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
  /** Tempo de conversão IFC → Fragments, em milissegundos. */
  loadMs: number;
}

const SELECTION_STYLE: FRAGS.MaterialDefinition = {
  color: new THREE.Color("#ff8a00"),
  renderedFaces: 1 as FRAGS.RenderedFaces, // RenderedFaces.TWO
  opacity: 1,
  transparent: false,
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

  /** Converte um IFC em Fragments (no worker) e adiciona à cena. */
  async loadIfc(bytes: Uint8Array, name: string): Promise<LoadedModel> {
    const t0 = performance.now();
    const model = await this.loader.load(bytes, true, name);
    await this.fitToModel(model);
    return { id: model.modelId, name, loadMs: performance.now() - t0 };
  }

  /** Exporta o modelo já convertido para o formato .frag (cache de reabertura rápida). */
  async exportFragments(modelId: string): Promise<ArrayBuffer> {
    const model = this.requireModel(modelId);
    return model.getBuffer(false);
  }

  /** Carrega um .frag previamente exportado. */
  async loadFragments(buffer: ArrayBuffer, modelId: string): Promise<void> {
    const model = await this.fragments.core.load(buffer, { modelId });
    await this.fitToModel(model);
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
    const [data] = await this.requireModel(modelId).getItemsData([localId], {
      attributesDefault: true,
      relations: {
        IsDefinedBy: { attributes: true, relations: true },
        DefinesOcurrence: { attributes: false, relations: false },
      },
      relationsDefault: { attributes: false, relations: false },
    });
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

  private async fitToModel(model: FRAGS.FragmentsModel): Promise<void> {
    const box = model.box;
    if (!this.world || box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    await this.world.camera.controls.fitToSphere(sphere, true);
  }

  private requireModel(modelId: string): FRAGS.FragmentsModel {
    const model = this.fragments.list.get(modelId);
    if (!model) throw new Error(`Modelo não encontrado: ${modelId}`);
    return model;
  }
}
