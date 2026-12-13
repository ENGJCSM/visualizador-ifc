/**
 * Rastreabilidade: de onde vem cada elemento (pavimento), do que é feito (material) e a que
 * disciplina pertence, sempre com o critério explícito.
 */
import type { SpatialNode } from "./spatial";

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);
const val = (o: Raw, k: string): unknown => (isObj(o[k]) && "value" in (o[k] as Raw) ? (o[k] as Raw).value : undefined);

/** Relações inversas que levariam de volta a outros elementos (não seguimos). */
const SKIP = new Set(["AssociatedTo", "ObjectTypeOf", "DefinesOccurrence", "AssociatedMaterials", "IsDefinedBy", "HasProperties", "ContainedInStructure"]);

/** Nomes dos IfcMaterial associados ao elemento (direto, listas, camadas, perfis, constituintes). */
export function materialsFrom(item: Raw): string[] {
  const out: string[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    const o = v as Raw;
    if (String(val(o, "_category") ?? "").toUpperCase() === "IFCMATERIAL") {
      const name = val(o, "Name");
      if (typeof name === "string" && name && !out.includes(name)) out.push(name);
      return;
    }
    for (const [k, child] of Object.entries(o)) if (!k.startsWith("_") && !SKIP.has(k)) walk(child, depth + 1);
  };
  walk(item.HasAssociations, 0);
  return out;
}

export type Discipline = "Estrutura" | "Arquitetura" | "Instalações" | "Outros";

const STRUCT = /^IFC(BEAM|COLUMN|FOOTING|PILE|MEMBER|PLATE|REINFORCINGBAR|REINFORCINGMESH|REINFORCINGELEMENT|TENDON|TENDONANCHOR|TENDONCONDUIT|CAISSONFOUNDATION|DEEPFOUNDATION|BEARING|STRUCTURAL\w*)(STANDARDCASE|ELEMENTEDCASE)?$/;
const MEP = /^IFC(FLOW|DUCT|PIPE|CABLE|DISTRIBUTION|AIRTERMINAL|AIRTOAIR|VALVE|PUMP|FAN|LIGHTFIXTURE|LAMP|SANITARYTERMINAL|ELECTRIC|OUTLET|SWITCHINGDEVICE|PROTECTIVEDEVICE|JUNCTIONBOX|ALARM|SENSOR|ACTUATOR|CONTROLLER|TANK|BOILER|CHILLER|COIL|COMPRESSOR|CONDENSER|COOLINGTOWER|COOLEDBEAM|DAMPER|FILTER|HEATEXCHANGER|HUMIDIFIER|UNITARYEQUIPMENT|UNITARYCONTROLELEMENT|SPACEHEATER|WASTETERMINAL|FIRESUPPRESSIONTERMINAL|STACKTERMINAL|ENERGYCONVERSIONDEVICE|COMMUNICATIONSAPPLIANCE|AUDIOVISUALAPPLIANCE|TRANSFORMER|MOTORCONNECTION|INTERCEPTOR|EVAPORA|BURNER|MEDICALDEVICE|SOLARDEVICE|ENGINE|TUBEBUNDLE)/;
const ARCH = /^IFC(WALL|CURTAINWALL|DOOR|WINDOW|COVERING|ROOF|STAIR|STAIRFLIGHT|RAMP|RAMPFLIGHT|RAILING|FURNISHINGELEMENT|FURNITURE|SYSTEMFURNITUREELEMENT|SPACE|SLAB|CHIMNEY|SHADINGDEVICE|BUILDINGELEMENTPROXY)(STANDARDCASE|ELEMENTEDCASE)?$/;

/**
 * Disciplina por regras, nesta ordem: (1) LoadBearing verdadeiro no Pset *Common; (2) classe IFC
 * estrutural; (3) categoria "Structural"/"Estrutural" no nome ou tipo; (4) classe de instalações;
 * (5) classe arquitetônica; (6) demais: Outros.
 */
export function disciplineOf(category: string | null, nameOrType: string | null, loadBearing: boolean | null): { discipline: Discipline; criterion: string } {
  const c = (category ?? "").toUpperCase();
  if (loadBearing === true) return { discipline: "Estrutura", criterion: "LoadBearing = verdadeiro" };
  if (STRUCT.test(c)) return { discipline: "Estrutura", criterion: "classe IFC estrutural" };
  if (nameOrType && /\b(structural|estrutural)/i.test(nameOrType)) return { discipline: "Estrutura", criterion: "categoria estrutural no nome" };
  if (MEP.test(c)) return { discipline: "Instalações", criterion: "classe IFC de instalações" };
  if (ARCH.test(c)) return { discipline: "Arquitetura", criterion: "classe IFC arquitetônica" };
  return { discipline: "Outros", criterion: "sem regra para a classe" };
}

/** localId do elemento → pavimento ancestral (pela árvore espacial). */
export function storeyIndex(nodes: readonly SpatialNode[]): Map<number, { localId: number; name: string }> {
  const idx = new Map<number, { localId: number; name: string }>();
  const walk = (list: readonly SpatialNode[], storey: { localId: number; name: string } | null) => {
    for (const n of list) {
      const here = n.category === "IFCBUILDINGSTOREY" && n.localId !== null ? { localId: n.localId, name: n.name ?? `Pavimento ${n.localId}` } : storey;
      if (storey && n.localId !== null && n.category !== "IFCBUILDINGSTOREY") idx.set(n.localId, storey);
      walk(n.children, here);
    }
  };
  walk(nodes, null);
  return idx;
}

/** LoadBearing de qualquer Pset_*Common, quando declarado. */
export function loadBearingFrom(groups: ReadonlyArray<{ name: string; properties: ReadonlyArray<{ name: string; value: unknown }> }>): boolean | null {
  for (const g of groups) {
    if (!/^Pset_.*Common$/i.test(g.name)) continue;
    const p = g.properties.find((x) => x.name === "LoadBearing");
    if (p && typeof p.value === "boolean") return p.value;
  }
  return null;
}

export interface TraceRecord {
  localId: number;
  guid: string | null;
  tag: string | null;
  category: string | null;
  name: string | null;
  objectType: string | null;
  typeName: string | null;
  materials: string[];
  /** De onde veio o material: associado ao próprio elemento, herdado do tipo, ou nenhum. */
  materialSource?: "elemento" | "tipo" | "nenhum";
  storey: string | null;
  discipline: Discipline;
  criterion: string;
}

export interface TraceSummary {
  byDiscipline: Array<{ key: string; count: number }>;
  byMaterial: Array<{ key: string; count: number }>;
  /** pavimento → disciplina → quantidade */
  matrix: Map<string, Map<string, number>>;
  storeys: string[];
}

const ranked = (m: Map<string, number>) =>
  [...m.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => Number(a.key.startsWith("(")) - Number(b.key.startsWith("(")) || b.count - a.count || a.key.localeCompare(b.key));

export function summarizeTraceability(records: ReadonlyArray<Pick<TraceRecord, "discipline" | "materials" | "storey">>): TraceSummary {
  const disc = new Map<string, number>(), mat = new Map<string, number>(), matrix = new Map<string, Map<string, number>>();
  const storeys: string[] = [];
  for (const r of records) {
    disc.set(r.discipline, (disc.get(r.discipline) ?? 0) + 1);
    if (r.materials.length === 0) mat.set("(sem material)", (mat.get("(sem material)") ?? 0) + 1);
    for (const m of r.materials) mat.set(m, (mat.get(m) ?? 0) + 1);
    const s = r.storey ?? "(sem pavimento)";
    if (!matrix.has(s)) {
      matrix.set(s, new Map());
      storeys.push(s);
    }
    const row = matrix.get(s)!;
    row.set(r.discipline, (row.get(r.discipline) ?? 0) + 1);
  }
  return { byDiscipline: ranked(disc), byMaterial: ranked(mat), matrix, storeys };
}
