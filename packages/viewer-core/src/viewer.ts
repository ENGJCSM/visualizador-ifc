import * as OBC from "@thatopen/components";
import * as OBF from "@thatopen/components-front";
import type * as FRAGS from "@thatopen/fragments";
import * as THREE from "three";
import * as WEBIFC from "web-ifc";
import { flattenItemData, type ElementProperties } from "./properties";
import { collectLocalIds, normalizeSpatialTree, type SpatialNode } from "./spatial";
import { cacheKeyFor, type ModelCache } from "./cache";
import { buildPropertiesTable, toCsv } from "./table";
import { aggregateByClass, buildStoreyTable, parseUnits, type ClassSummary, type ProjectUnits, type StoreyRow } from "./reports";
import { descendantIds } from "./spatial";
import { disciplineOf, loadBearingFrom, materialsFrom, storeyIndex, type TraceRecord } from "./traceability";
import {
  KIND_BY_CLASS,
  arcLength3,
  circleArcLength,
  dist3,
  inferHosts,
  polylineLength,
  rebarDesignation,
  type HostConfidence,
  type P3,
  type RebarRecord,
  type ReinforcementKind,
} from "./rebar";
import { splitBarName } from "./eberick";
import { extractMeshes, type ExtractOptions, type ExtractedScene } from "./meshes";

/** Parâmetros de uma armadura lidos do IFC (unidade do arquivo). */
export interface ReinforcementParams {
  kind: ReinforcementKind;
  radius: number | null;
  radiusSource: string;
  /** BarLength > 0 (0 é tratado como ausente). */
  barLength: number | null;
  /** Soma dos comprimentos das diretrizes dos sólidos varridos. */
  geoLength: number | null;
  /** Soma de π·r²·L dos sólidos varridos. */
  geoVolume: number | null;
  sweptCount: number;
}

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

/** Cadeia de materiais do IFC: conjuntos de camadas, perfis, constituintes e listas. */
const MATERIAL_RELATIONS: Record<string, { attributes: boolean; relations: boolean }> = Object.fromEntries(
  ["HasAssociations", "RelatingMaterial", "ForLayerSet", "MaterialLayers", "ForProfileSet", "MaterialProfiles", "MaterialConstituents", "Materials", "Material"].map((k) => [k, { attributes: true, relations: true }]),
);

const TRACE_QUERY: Partial<FRAGS.ItemsDataConfig> = {
  attributesDefault: true,
  relations: {
    ...MATERIAL_RELATIONS,
    IsDefinedBy: { attributes: true, relations: true },
    DefinesOcurrence: { attributes: false, relations: false },
  },
  relationsDefault: { attributes: false, relations: false },
};

/** Classes que podem hospedar armaduras. */
const HOST_CLASSES = [/^IFCBEAM/, /^IFCCOLUMN/, /^IFCSLAB/, /^IFCWALL/, /^IFCFOOTING$/, /^IFCPILE$/, /^IFCMEMBER/, /^IFCPLATE/, /^IFCSTAIR/, /^IFCROOF$/, /^IFCRAMP/];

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
  private wasmPath = "";
  private rebarApi: WEBIFC.IfcAPI | null = null;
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

    this.wasmPath = options.wasmPath;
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

  /**
   * O traço de contorno (pen) do pós-processamento desenha as arestas de todos os elementos,
   * inclusive os ocultos. Enquanto houver algo oculto, usamos cor + sombras sem o traço.
   */
  private setPartialView(partial: boolean): void {
    const pp = this.world?.renderer?.postproduction;
    if (!pp) return;
    const style = partial ? OBF.PostproductionAspect.COLOR_SHADOWS : OBF.PostproductionAspect.COLOR_PEN_SHADOWS;
    if (pp.style !== style) pp.style = style;
  }

  async setModelVisible(modelId: string, visible: boolean): Promise<void> {
    if (!visible) this.setPartialView(true);
    await this.requireModel(modelId).setVisible(undefined, visible);
    await this.fragments.core.update(true);
  }

  async setItemsVisible(modelId: string, localIds: number[], visible: boolean): Promise<void> {
    if (!visible) this.setPartialView(true);
    await this.requireModel(modelId).setVisible(localIds, visible);
    await this.fragments.core.update(true);
  }

  /** Mostra apenas os elementos indicados (útil quando outros elementos os escondem). */
  async isolate(modelId: string, localIds: number[]): Promise<void> {
    this.setPartialView(true);
    await this.components.get(OBC.Hider).isolate({ [modelId]: new Set(localIds) });
    await this.fragments.core.update(true);
  }

  /** Torna todos os elementos de todos os modelos visíveis novamente e remove cores temporárias. */
  async showAll(): Promise<void> {
    await this.components.get(OBC.Hider).set(true);
    this.setPartialView(false);
    await this.fragments.resetHighlight();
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

  /**
   * Rastreabilidade de cada elemento: identificadores, tipo, materiais associados, pavimento e
   * disciplina (com o critério usado). Também devolve as propriedades já lidas.
   */
  async getTraceability(
    modelId: string,
    localIds: number[],
    tree: SpatialNode[],
    onProgress?: (done: number) => void,
  ): Promise<Array<TraceRecord & { props: ElementProperties }>> {
    const model = this.requireModel(modelId);
    const storeys = storeyIndex(tree);
    const out: Array<TraceRecord & { props: ElementProperties }> = [];
    const BATCH = 400;
    const str = (v: unknown) => (typeof v === "string" && v ? v : null);
    const typeOf = new Map<number, number>(); // elemento -> objeto de tipo
    for (let i = 0; i < localIds.length; i += BATCH) {
      const ids = localIds.slice(i, i + BATCH);
      const data = await model.getItemsData(ids, TRACE_QUERY);
      data.forEach((d, j) => {
        const raw = d as Record<string, unknown>;
        const props = flattenItemData(raw);
        const attr = (k: string) => (props.groups[0]!.properties.find((p) => p.name === k)?.value ?? null);
        const defs = Array.isArray(raw.IsDefinedBy) ? (raw.IsDefinedBy as Record<string, unknown>[]) : [];
        const type = defs.find((x) => /TYPE$|STYLE$/.test(String((x._category as { value?: unknown } | undefined)?.value ?? "")));
        const typeName = type ? str((type.Name as { value?: unknown } | undefined)?.value) : null;
        const objectType = str(attr("ObjectType"));
        const { discipline, criterion } = disciplineOf(props.category, `${props.name ?? ""} ${objectType ?? ""} ${typeName ?? ""}`, loadBearingFrom(props.groups));
        const id = ids[j]!;
        const typeId = (type?._localId as { value?: unknown } | undefined)?.value;
        if (typeof typeId === "number") typeOf.set(id, typeId);
        const own = materialsFrom(raw);
        out.push({
          localId: id,
          guid: props.guid,
          tag: str(attr("Tag")),
          category: props.category,
          name: props.name,
          objectType,
          typeName,
          materials: own,
          materialSource: own.length ? "elemento" : "nenhum",
          storey: storeys.get(id)?.name ?? null,
          discipline,
          criterion,
          props,
        });
      });
      onProgress?.(Math.min(i + BATCH, localIds.length));
    }
    // Material herdado do tipo (IfcRelDefinesByType → tipo → IfcRelAssociatesMaterial), como o IFC prevê.
    const missing = out.filter((r) => !r.materials.length && typeOf.has(r.localId));
    const typeIds = [...new Set(missing.map((r) => typeOf.get(r.localId)!))];
    if (typeIds.length) {
      const typeData = await model.getItemsData(typeIds, {
        attributesDefault: true,
        relations: MATERIAL_RELATIONS,
        relationsDefault: { attributes: false, relations: false },
      });
      const typeMats = new Map(typeIds.map((t, k) => [t, materialsFrom(typeData[k] as Record<string, unknown>)]));
      for (const r of missing) {
        const m = typeMats.get(typeOf.get(r.localId)!) ?? [];
        if (m.length) {
          r.materials = m;
          r.materialSource = "tipo";
        }
      }
    }
    return out;
  }

  /** Instância própria do web-ifc (a do IfcLoader é liberada após cada conversão). */
  private async ifcApi(): Promise<WEBIFC.IfcAPI> {
    if (!this.rebarApi) {
      const api = new WEBIFC.IfcAPI();
      api.SetWasmPath(this.wasmPath, true);
      await api.Init();
      this.rebarApi = api;
    }
    return this.rebarApi;
  }

  /**
   * Lê do próprio arquivo IFC, com o web-ifc, a geometria de cada armadura (barras, telas,
   * cabos e ancoragens): raio e comprimento de cada IfcSweptDiskSolid, medindo a diretriz
   * (polilinhas, curvas compostas, arcos, curvas indexadas) e aplicando a escala dos
   * IfcMappedItem. Valores na unidade do arquivo; a conversão é feita por quem chama.
   */
  async readReinforcement(bytes: Uint8Array): Promise<Map<string, ReinforcementParams>> {
    const api = await this.ifcApi();
    const mid = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false });
    const out = new Map<string, ReinforcementParams>();
    try {
      const line = (id: number) => api.GetLine(mid, id, false) as Record<string, unknown> & { type: number };
      const ref = (v: unknown): number | null => (v && typeof v === "object" && "value" in v && typeof (v as { value: unknown }).value === "number" ? ((v as { value: number }).value) : null);
      const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
      const nums = (v: unknown): number[] => list(v).map((x) => (typeof x === "number" ? x : ref(x))).filter((x): x is number => x !== null);
      const point = (id: number): P3 => {
        const c = nums(line(id).Coordinates);
        return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0];
      };
      // Unidade de ângulo (para arcos parametrizados).
      let angleToRad = 1;
      const angleIds = api.GetLineIDsWithType(mid, WEBIFC.IFCCONVERSIONBASEDUNIT, true);
      for (let i = 0; i < angleIds.size(); i++) {
        const u = line(angleIds.get(i));
        const t = (u.UnitType as { value?: string } | undefined)?.value;
        if (t === "PLANEANGLEUNIT" && /deg|grau/i.test(String((u.Name as { value?: string } | undefined)?.value ?? ""))) angleToRad = Math.PI / 180;
      }

      const curveMemo = new Map<number, number | null>();
      const curveLength = (id: number, depth = 0): number | null => {
        if (curveMemo.has(id)) return curveMemo.get(id)!;
        if (depth > 8) return null;
        const c = line(id);
        let L: number | null = null;
        switch (c.type) {
          case WEBIFC.IFCPOLYLINE:
            L = polylineLength(list(c.Points).map((p) => point(ref(p)!)));
            break;
          case WEBIFC.IFCCOMPOSITECURVE: {
            let s = 0;
            for (const seg of list(c.Segments)) {
              const sl = line(ref(seg)!);
              const parent = ref(sl.ParentCurve);
              const l = parent !== null ? curveLength(parent, depth + 1) : null;
              if (l === null) return null;
              s += l;
            }
            L = s;
            break;
          }
          case WEBIFC.IFCINDEXEDPOLYCURVE: {
            const pl = line(ref(c.Points)!);
            const pts: P3[] = list(pl.CoordList).map((row) => {
              const v = nums(row);
              return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
            });
            const segs = list(c.Segments);
            if (!segs.length) L = polylineLength(pts);
            else {
              let s = 0;
              for (const sg of segs) {
                const o = sg as { type?: number; name?: string; value?: unknown; label?: string };
                const idx = nums(o.value ?? o).map((k) => k - 1);
                const isArc = /ARC/i.test(String(o.label ?? o.name ?? "")) || o.type === WEBIFC.IFCARCINDEX;
                if (isArc && idx.length === 3) s += arcLength3(pts[idx[0]!]!, pts[idx[1]!]!, pts[idx[2]!]!);
                else s += polylineLength(idx.map((k) => pts[k]!).filter(Boolean));
              }
              L = s;
            }
            break;
          }
          case WEBIFC.IFCTRIMMEDCURVE: {
            const basis = line(ref(c.BasisCurve)!);
            const trims = (t: unknown) => list(t).map((x) => x as { type?: number; value?: unknown });
            const t1 = trims(c.Trim1);
            const t2 = trims(c.Trim2);
            const p1 = t1.map((x) => ref(x)).find((x) => x !== null);
            const p2 = t2.map((x) => ref(x)).find((x) => x !== null);
            const par1 = t1.find((x) => typeof x.value === "number" && x.type !== 5)?.value as number | undefined;
            const par2 = t2.find((x) => typeof x.value === "number" && x.type !== 5)?.value as number | undefined;
            const sense = (c.SenseAgreement as { value?: unknown } | undefined)?.value !== false && (c.SenseAgreement as { value?: unknown } | undefined)?.value !== "F";
            if (basis.type === WEBIFC.IFCLINE) {
              if (p1 != null && p2 != null) L = dist3(point(p1), point(p2));
              else if (par1 !== undefined && par2 !== undefined) {
                const dir = line(ref(basis.Dir)!);
                const mag = Number((dir.Magnitude as { value?: number } | undefined)?.value ?? 1);
                L = Math.abs(par2 - par1) * mag;
              }
            } else if (basis.type === WEBIFC.IFCCIRCLE) {
              const R = Number((basis.Radius as { value?: number } | undefined)?.value ?? NaN);
              if (par1 !== undefined && par2 !== undefined) {
                const k = Math.abs(par2 - par1) > 2 * Math.PI + 1e-6 ? Math.PI / 180 : angleToRad;
                L = circleArcLength(R, par1, par2, k, sense);
              } else if (p1 != null && p2 != null) {
                const a = point(p1);
                const b = point(p2);
                const chord = dist3(a, b);
                L = 2 * R * Math.asin(Math.min(1, chord / (2 * R))); // arco menor
              }
            }
            break;
          }
          case WEBIFC.IFCCIRCLE:
            L = 2 * Math.PI * Number((c.Radius as { value?: number } | undefined)?.value ?? NaN);
            break;
          case WEBIFC.IFCLINE:
            L = null;
            break;
          default:
            L = null;
        }
        if (L !== null && !Number.isFinite(L)) L = null;
        curveMemo.set(id, L);
        return L;
      };

      type Swept = { radius: number; length: number | null };
      const itemMemo = new Map<number, Swept[]>();
      const sweptOfItem = (id: number, depth: number): Swept[] => {
        if (depth > 6) return [];
        if (itemMemo.has(id)) return itemMemo.get(id)!;
        const l = line(id);
        let res: Swept[] = [];
        if (l.type === WEBIFC.IFCSWEPTDISKSOLID || l.type === WEBIFC.IFCSWEPTDISKSOLIDPOLYGONAL) {
          const r = ref(l.Radius) ?? Number((l.Radius as { value?: number } | undefined)?.value ?? NaN);
          const dir = ref(l.Directrix);
          res = Number.isFinite(r) ? [{ radius: r, length: dir !== null ? curveLength(dir) : null }] : [];
        } else if (l.type === WEBIFC.IFCMAPPEDITEM) {
          const map = ref(l.MappingSource);
          const target = ref(l.MappingTarget);
          const scale = target !== null ? Number((line(target).Scale as { value?: number } | undefined)?.value ?? 1) || 1 : 1;
          const repId = map !== null ? ref(line(map).MappedRepresentation) : null;
          res = (repId !== null ? sweptOfRep(repId, depth + 1) : []).map((s) => ({ radius: s.radius * scale, length: s.length === null ? null : s.length * scale }));
        } else if (l.type === WEBIFC.IFCBOOLEANRESULT || l.type === WEBIFC.IFCBOOLEANCLIPPINGRESULT) {
          const first = ref(l.FirstOperand);
          res = first !== null ? sweptOfItem(first, depth + 1) : [];
        }
        itemMemo.set(id, res);
        return res;
      };
      const sweptOfRep = (repId: number, depth: number): Swept[] => list(line(repId).Items).flatMap((it) => {
        const id = ref(it);
        return id !== null ? sweptOfItem(id, depth) : [];
      });

      const classes: Array<[number, ReinforcementKind]> = [
        [WEBIFC.IFCREINFORCINGBAR, "barra"],
        [WEBIFC.IFCREINFORCINGMESH, "tela"],
        [WEBIFC.IFCTENDON, "cabo"],
        [WEBIFC.IFCTENDONANCHOR, "ancoragem"],
      ];
      const positive = (v: unknown) => {
        const n = ref(v) ?? (typeof (v as { value?: unknown } | undefined)?.value === "number" ? ((v as { value: number }).value) : null);
        return n !== null && n > 0 ? n : null;
      };
      for (const [cls, kind] of classes) {
        const ids = api.GetLineIDsWithType(mid, cls, true);
        for (let i = 0; i < ids.size(); i++) {
          const el = line(ids.get(i));
          const guid = (el.GlobalId as { value?: string } | undefined)?.value;
          if (!guid) continue;
          const shape = ref(el.Representation);
          const swept: Swept[] = [];
          if (shape !== null) {
            const reps = list(line(shape).Representations).map(ref).filter((x): x is number => x !== null);
            // Usa só a representação "Body" quando houver mais de uma (evita contar eixos).
            const body = reps.filter((r) => /body/i.test(String((line(r).RepresentationIdentifier as { value?: string } | undefined)?.value ?? "")));
            for (const r of body.length ? body : reps) swept.push(...sweptOfRep(r, 0));
          }
          const nominal = positive(el.NominalDiameter);
          const barLength = positive(el.BarLength); // o Eberick grava 0: tratamos como ausente
          const geoLength = swept.length && swept.every((s) => s.length !== null) ? swept.reduce((a, s) => a + s.length!, 0) : null;
          const geoVolume = swept.length && swept.every((s) => s.length !== null) ? swept.reduce((a, s) => a + Math.PI * s.radius ** 2 * s.length!, 0) : null;
          const radii = [...new Set(swept.map((s) => Math.round(s.radius * 1e9) / 1e9))];
          let radius: number | null = nominal !== null ? nominal / 2 : null;
          let radiusSource = nominal !== null ? "atributo NominalDiameter" : "não informado";
          if (radius === null && radii.length === 1) {
            radius = radii[0]!;
            radiusSource = "IfcSweptDiskSolid.Radius (geometria)";
          }
          out.set(guid, {
            kind,
            radius,
            radiusSource,
            barLength,
            geoLength,
            geoVolume,
            sweptCount: swept.length,
          });
        }
      }
    } finally {
      api.CloseModel(mid);
    }
    return out;
  }

  /**
   * Análise completa das armaduras: designação, função, raio, comprimento (com a origem de cada
   * número), pavimento, material e hospedeiro. O hospedeiro vem primeiro do nome da barra
   * (padrão Eberick "V1 - Estribo"), e só na falta dele da geometria (caixas envolventes).
   */
  async getRebarRecords(
    modelId: string,
    file: Blob,
    traces: ReadonlyArray<TraceRecord & { props: ElementProperties }>,
    lengthToSI: number,
  ): Promise<RebarRecord[]> {
    const model = this.requireModel(modelId);
    const bars = traces.filter((t) => t.category !== null && t.category in KIND_BY_CLASS);
    if (bars.length === 0) return [];
    const params = await this.readReinforcement(new Uint8Array(await file.arrayBuffer()));
    const hostTraces = traces.filter((t) => t.category && HOST_CLASSES.some((re) => re.test(t.category!)));
    const [barBoxes, hostBoxes] = await Promise.all([
      model.getBoxes(bars.map((b) => b.localId)),
      hostTraces.length ? model.getBoxes(hostTraces.map((h) => h.localId)) : Promise.resolve([] as THREE.Box3[]),
    ]);
    const hostBox = new Map(hostTraces.map((h, i) => [h.localId, hostBoxes[i]!]));
    const barBox = new Map(bars.map((b, i) => [b.localId, barBoxes[i]!]));
    const geo = inferHosts(
      bars.map((b) => ({ localId: b.localId, box: barBox.get(b.localId)! })).filter((b) => b.box && !b.box.isEmpty()),
      hostTraces.map((h) => ({ localId: h.localId, box: hostBox.get(h.localId)! })).filter((h) => h.box && !h.box.isEmpty()),
    );
    // Índice de hospedeiros por nome (o Eberick repete nomes entre pilar e sapata: "P1").
    const byName = new Map<string, Array<TraceRecord & { props: ElementProperties }>>();
    for (const h of hostTraces) {
      if (!h.name) continue;
      const k = h.name.trim();
      byName.set(k, [...(byName.get(k) ?? []), h]);
    }
    const byId = new Map(traces.map((t) => [t.localId, t]));
    const label = (t: TraceRecord) => `${(t.name ?? t.category ?? "").split(":").slice(-2).join(":").trim()} · #${t.tag ?? t.localId}`;
    const vol = (b: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) =>
      Math.max(0, b.max.x - b.min.x) * Math.max(0, b.max.y - b.min.y) * Math.max(0, b.max.z - b.min.z);
    return bars.map((b) => {
      const p = b.guid ? params.get(b.guid) : undefined;
      const { host: hostName, role } = splitBarName(b.name);
      // 1) hospedeiro declarado pelo nome
      let host: (TraceRecord & { props: ElementProperties }) | undefined;
      let confidence: HostConfidence = "nenhum";
      let hostSource = "não identificado";
      const cands = hostName ? byName.get(hostName) ?? [] : [];
      if (cands.length === 1) {
        host = cands[0];
        confidence = "declarada";
        hostSource = "nome da barra (padrão Eberick)";
      } else if (cands.length > 1) {
        // Mesmo nome em mais de um elemento: escolhe o que contém o centro da barra (ou o mais próximo).
        const bb = barBox.get(b.localId);
        const c = bb ? bb.getCenter(new THREE.Vector3()) : null;
        let best: { t: (typeof cands)[number]; d: number; v: number } | null = null;
        for (const t of cands) {
          const hb = hostBox.get(t.localId);
          if (!hb || !c) continue;
          const d = hb.distanceToPoint(c);
          const v = vol(hb);
          if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) < 1e-9 && v < best.v)) best = { t, d, v };
        }
        if (best) {
          host = best.t;
          confidence = "declarada";
          hostSource = "nome da barra + posição (nome repetido)";
        }
      }
      // 2) inferência geométrica
      if (!host) {
        const h = geo.get(b.localId);
        if (h?.host != null) {
          host = byId.get(h.host);
          confidence = h.confidence;
          hostSource = "geometria (caixa envolvente)";
        }
      }
      // Comprimento: BarLength > diretriz medida na geometria > propriedade de comprimento.
      const lenProp = b.props.groups
        .filter((g) => g.kind !== "attributes")
        .flatMap((g) => g.properties.map((x) => ({ ...x, g: g.name })))
        .find((x) => typeof x.value === "number" && (x.value as number) > 0 && /length|longitud|comprimento/i.test(x.name) && /LENGTH|LengthValue/i.test(x.type ?? ""));
      let lengthM: number | null = null;
      let lengthSource = "não informado";
      if (p?.barLength != null) {
        lengthM = p.barLength * lengthToSI;
        lengthSource = "atributo BarLength";
      } else if (p?.geoLength != null) {
        lengthM = p.geoLength * lengthToSI;
        lengthSource = "diretriz do IfcSweptDiskSolid (geometria)";
      } else if (lenProp) {
        lengthM = (lenProp.value as number) * lengthToSI;
        lengthSource = `${lenProp.g}.${lenProp.name}`;
      }
      const kind = p?.kind ?? KIND_BY_CLASS[b.category!] ?? "barra";
      const radiusM = p?.radius != null ? p.radius * lengthToSI : null;
      // Volume: para barras com raio nominal, π·r²·L; para telas/cabos, a soma da geometria.
      let volumeM3: number | null = null;
      if (kind !== "barra" && p?.geoVolume != null) volumeM3 = p.geoVolume * lengthToSI ** 3;
      return {
        localId: b.localId,
        guid: b.guid,
        tag: b.tag,
        designation:
          !b.objectType && !b.typeName && role && radiusM !== null
            ? `ø ${(Math.round(radiusM * 20000) / 10).toLocaleString("pt-BR", { minimumFractionDigits: 1 })} mm`
            : rebarDesignation(b.objectType ?? b.typeName, b.name),
        radiusM,
        radiusSource: p?.radiusSource ?? "não informado",
        lengthM,
        lengthSource,
        storey: b.storey,
        material: b.materials[0] ?? null,
        hostLabel: host ? label(host) : null,
        hostCategory: host?.category ?? null,
        hostGuid: host?.guid ?? null,
        hostConfidence: confidence,
        hostSource,
        kind,
        role,
        volumeM3,
      };
    });
  }

  /**
   * Malhas trianguladas do arquivo (em metros, já posicionadas), para as vistas de
   * renderização avançada (Armaduras 3D e Babylon). Lê o IFC de novo com o web-ifc.
   */
  async extractMeshes(file: Blob, options: ExtractOptions = {}): Promise<ExtractedScene> {
    const api = await this.ifcApi();
    return extractMeshes(api, new Uint8Array(await file.arrayBuffer()), options);
  }

  /** Pinta grupos de elementos com cores próprias (ex.: armaduras por diâmetro). */
  async colorize(modelId: string, groups: Array<{ localIds: number[]; color: string; opacity?: number }>): Promise<void> {
    for (const g of groups) {
      const op = g.opacity ?? 1;
      await this.fragments.highlight(
        { color: new THREE.Color(g.color), opacity: op, transparent: op < 1, renderedFaces: 1 as FRAGS.RenderedFaces },
        { [modelId]: new Set(g.localIds) },
      );
    }
    await this.fragments.core.update(true);
  }

  /** Mostra só estes elementos (de um modelo), sem mexer na seleção. */
  async isolateMany(modelId: string, localIds: number[]): Promise<void> {
    await this.isolate(modelId, localIds);
  }

  /** Remove cores aplicadas por colorize(). */
  async resetColors(): Promise<void> {
    await this.fragments.resetHighlight();
    await this.fragments.core.update(true);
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
