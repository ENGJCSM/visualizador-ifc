/**
 * Perfil AltoQi Eberick: reconhece os conjuntos de propriedades que o Eberick grava no IFC e
 * transforma em informação de engenharia (dimensionamento, cargas, quantitativos).
 *
 * Conferido em arquivos reais exportados pelo Eberick 2025-06 e 2026-09:
 *  - AltoQi_Eberick_Elemento   (Elemento, Tipo, Seção_bw, Seção_h, Elevação, Taxa de armadura)
 *  - AltoQi_Eberick_Padrão     (Ambiente, Cobrimento, Classe de concreto) — a ajuda também grafa "Ebercik"
 *  - AltoQi_Eberick_Cargas     (G2, Q, S, A, AS…)
 *  - AltoQi_Eberick-Itens_associados (Status + um insumo por propriedade: "Concreto - C-30 - …" m³,
 *    "Forma - …" m², "Armadura - Aço CA50 - ø 8.0 mm" kg)
 *  - AltoQi_Eberick-Item_N     (opção "Lista de itens": um Pset por insumo)
 *  - Pset_ConcreteElementGeneral, Pset_BeamCommon, Pset_ColumnCommon, Pset_FootingCommon…
 */

import type { ElementProperties, PropertyGroup } from "./properties";

export type EberickSection = "dimensionamento" | "padrao" | "cargas" | "quantitativos" | "norma" | "outro";

const ALTOQI = /^altoqi[\s_-]*eb[a-z]*k/i; // Eberick, Ebercik…

export function psetSection(name: string): EberickSection {
  const n = name.normalize("NFD").replace(/[̀-ͯ]/g, "");
  if (ALTOQI.test(n)) {
    if (/itens?[\s_-]*associados|item[\s_-]*\d+/i.test(n)) return "quantitativos";
    if (/cargas?/i.test(n)) return "cargas";
    if (/padr/i.test(n)) return "padrao";
    return "dimensionamento";
  }
  if (/^Pset_(ConcreteElementGeneral|\w+Common)$/i.test(n)) return "norma";
  return "outro";
}

export const SECTION_LABEL: Record<EberickSection, string> = {
  dimensionamento: "Eberick · Elemento",
  padrao: "Eberick · Padrão",
  cargas: "Eberick · Cargas",
  quantitativos: "Eberick · Quantitativos",
  norma: "IFC padrão (buildingSMART)",
  outro: "Outros",
};

const SECTION_ORDER: EberickSection[] = ["dimensionamento", "quantitativos", "padrao", "cargas", "norma", "outro"];

export function isEberickPset(name: string): boolean {
  return ALTOQI.test(name.normalize("NFD").replace(/[̀-ͯ]/g, ""));
}

/** Ordena os grupos de propriedades: atributos, depois Eberick, depois o resto. */
export function orderGroups(groups: readonly PropertyGroup[]): Array<PropertyGroup & { section: EberickSection | "atributos" }> {
  const tagged = groups.map((g) => ({ ...g, section: g.kind === "attributes" ? ("atributos" as const) : psetSection(g.name) }));
  const rank = (s: EberickSection | "atributos") => (s === "atributos" ? 99 : SECTION_ORDER.indexOf(s));
  return tagged.sort((a, b) => rank(a.section) - rank(b.section));
}

export type ItemKind = "concreto" | "forma" | "armadura" | "tela" | "protensao" | "outro";

export interface QuantityItem {
  /** Descrição como veio do Eberick. */
  name: string;
  kind: ItemKind;
  /** Especificação sem o prefixo (ex.: "C-30 - Abatimento 10 cm", "Aço CA50 - ø 8.0 mm"). */
  spec: string;
  value: number;
  unit: "m³" | "m²" | "kg" | "m" | "un" | "";
  steelGrade: string | null;
  diameterMm: number | null;
}

const UNIT_BY_TYPE: Record<string, QuantityItem["unit"]> = {
  IFCVOLUMEMEASURE: "m³",
  IFCAREAMEASURE: "m²",
  IFCMASSMEASURE: "kg",
  IFCLENGTHMEASURE: "m",
  IFCCOUNTMEASURE: "un",
  VolumeValue: "m³",
  AreaValue: "m²",
  WeightValue: "kg",
  LengthValue: "m",
  CountValue: "un",
};

export function parseItemName(name: string): Pick<QuantityItem, "kind" | "spec" | "steelGrade" | "diameterMm"> {
  const n = name.trim();
  const [head, ...rest] = n.split(/\s+-\s+/);
  const spec = rest.join(" - ") || n;
  const h = (head ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  let kind: ItemKind = "outro";
  if (/^concreto/.test(h)) kind = "concreto";
  else if (/^f[oô]rma/.test(h)) kind = "forma";
  else if (/tela/.test(h) || /tela soldada/i.test(n)) kind = "tela";
  else if (/protens|cabo|cordoalha/.test(h)) kind = "protensao";
  else if (/^armadura|^aco/.test(h)) kind = "armadura";
  const grade = /\bC[AP][\s-]?(\d{2,3})\b/i.exec(n);
  const dia = /(\d+(?:[.,]\d+)?)\s*mm/i.exec(n);
  return {
    kind,
    spec,
    steelGrade: grade ? `${grade[0].slice(0, 2).toUpperCase()}${grade[1]}` : null,
    diameterMm: dia ? Number(dia[1]!.replace(",", ".")) : null,
  };
}

export type DesignStatus = "dimensionado" | "nao-dimensionado" | "erro" | null;

export function parseStatus(v: unknown): DesignStatus {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  if (/nao\s*dimension/.test(s)) return "nao-dimensionado";
  if (/erro/.test(s)) return "erro";
  if (/dimension/.test(s)) return "dimensionado";
  return null;
}

export interface EberickElementInfo {
  isEberick: boolean;
  status: DesignStatus;
  elementType: string | null;
  section: string | null;
  concreteClass: string | null;
  coverCm: number | null;
  reinforcementRatio: string | null;
  items: QuantityItem[];
  loads: Array<{ name: string; value: number }>;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Lê as informações do Eberick de um elemento. */
export function eberickInfo(p: ElementProperties): EberickElementInfo {
  const info: EberickElementInfo = {
    isEberick: false,
    status: null,
    elementType: null,
    section: null,
    concreteClass: null,
    coverCm: null,
    reinforcementRatio: null,
    items: [],
    loads: [],
  };
  let bw: number | null = null;
  let h: number | null = null;
  for (const g of p.groups) {
    if (g.kind === "attributes") continue;
    const sec = psetSection(g.name);
    if (sec !== "norma" && sec !== "outro") info.isEberick = true;
    for (const prop of g.properties) {
      const k = fold(prop.name);
      if (sec === "quantitativos") {
        if (k === "status") {
          info.status = parseStatus(prop.value);
          continue;
        }
        const value = num(prop.value);
        if (value === null) continue;
        info.items.push({ name: prop.name, value, unit: UNIT_BY_TYPE[prop.type ?? ""] ?? "", ...parseItemName(prop.name) });
      } else if (sec === "dimensionamento") {
        if (k === "elemento") info.elementType = str(prop.value);
        else if (/^secao_?bw|^bw$/.test(k)) bw = num(prop.value);
        else if (/^secao_?h$|^h$/.test(k)) h = num(prop.value);
        else if (/taxa de armadura/.test(k)) info.reinforcementRatio = str(prop.value) ?? (num(prop.value) !== null ? String(prop.value) : null);
        else if (k === "status") info.status = parseStatus(prop.value);
      } else if (sec === "padrao") {
        if (/classe de concreto/.test(k)) info.concreteClass = str(prop.value);
        else if (/cobrimento/.test(k)) info.coverCm = num(prop.value);
      } else if (sec === "cargas") {
        const v = num(prop.value);
        if (v !== null) info.loads.push({ name: prop.name, value: v });
      } else if (sec === "norma" && !info.concreteClass && k === "strengthclass") {
        info.concreteClass = str(prop.value);
      }
    }
  }
  if (bw !== null && h !== null) info.section = `${fmtDim(bw)} × ${fmtDim(h)}`;
  // A "Lista de itens" usa um Pset por insumo: o item pode vir como (Descrição, Quantidade, Unidade).
  return info;
}

const fmtDim = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

// ─── Resumo do projeto ──────────────────────────────────────────────────────

export interface EberickRow {
  localId: number;
  category: string | null;
  name: string | null;
  storey: string | null;
  info: EberickElementInfo;
}

export interface ItemTotal {
  key: string;
  kind: ItemKind;
  spec: string;
  unit: string;
  value: number;
  elements: number;
  diameterMm: number | null;
  steelGrade: string | null;
  localIds: number[];
}

export interface EberickSummary {
  elements: number;
  eberickElements: number;
  status: Record<"dimensionado" | "nao-dimensionado" | "erro" | "sem-status", number[]>;
  items: ItemTotal[];
  concreteM3: number;
  formworkM2: number;
  steelKg: number;
  /** Aço declarado por diâmetro (mm) → kg. */
  steelByDiameter: Map<number, number>;
  byStorey: Array<{ storey: string; concreteM3: number; formworkM2: number; steelKg: number; elements: number }>;
  byType: Array<{ type: string; concreteM3: number; formworkM2: number; steelKg: number; elements: number }>;
}

export function summarizeEberick(rows: readonly EberickRow[]): EberickSummary {
  const status: EberickSummary["status"] = { dimensionado: [], "nao-dimensionado": [], erro: [], "sem-status": [] };
  const items = new Map<string, ItemTotal>();
  const steelByDiameter = new Map<number, number>();
  const storeys = new Map<string, { storey: string; concreteM3: number; formworkM2: number; steelKg: number; elements: number }>();
  const types = new Map<string, { type: string; concreteM3: number; formworkM2: number; steelKg: number; elements: number }>();
  let concreteM3 = 0;
  let formworkM2 = 0;
  let steelKg = 0;
  let eb = 0;
  for (const r of rows) {
    if (!r.info.isEberick) continue;
    eb++;
    status[r.info.status ?? "sem-status"].push(r.localId);
    const sk = r.storey ?? "(sem pavimento)";
    const tk = r.info.elementType ?? (r.category ?? "").replace(/^IFC/, "");
    const st = storeys.get(sk) ?? { storey: sk, concreteM3: 0, formworkM2: 0, steelKg: 0, elements: 0 };
    const ty = types.get(tk) ?? { type: tk, concreteM3: 0, formworkM2: 0, steelKg: 0, elements: 0 };
    st.elements++;
    ty.elements++;
    for (const it of r.info.items) {
      // O Eberick grafa ora "ø", ora "Ø": é a mesma bitola.
      const key = `${it.name.replace(/Ø/g, "ø")}|${it.unit}`;
      const t = items.get(key) ?? { key, kind: it.kind, spec: it.name.replace(/Ø/g, "ø"), unit: it.unit, value: 0, elements: 0, diameterMm: it.diameterMm, steelGrade: it.steelGrade, localIds: [] };
      t.value += it.value;
      t.elements++;
      t.localIds.push(r.localId);
      items.set(key, t);
      if (it.kind === "concreto" && it.unit === "m³") {
        concreteM3 += it.value;
        st.concreteM3 += it.value;
        ty.concreteM3 += it.value;
      } else if (it.kind === "forma" && it.unit === "m²") {
        formworkM2 += it.value;
        st.formworkM2 += it.value;
        ty.formworkM2 += it.value;
      } else if ((it.kind === "armadura" || it.kind === "tela") && it.unit === "kg") {
        steelKg += it.value;
        st.steelKg += it.value;
        ty.steelKg += it.value;
        if (it.kind === "armadura" && it.diameterMm !== null) steelByDiameter.set(it.diameterMm, (steelByDiameter.get(it.diameterMm) ?? 0) + it.value);
      }
    }
    storeys.set(sk, st);
    types.set(tk, ty);
  }
  const kindRank: Record<ItemKind, number> = { concreto: 0, forma: 1, armadura: 2, tela: 3, protensao: 4, outro: 5 };
  return {
    elements: rows.length,
    eberickElements: eb,
    status,
    items: [...items.values()].sort((a, b) => kindRank[a.kind] - kindRank[b.kind] || (a.diameterMm ?? 0) - (b.diameterMm ?? 0) || a.spec.localeCompare(b.spec)),
    concreteM3,
    formworkM2,
    steelKg,
    steelByDiameter,
    byStorey: [...storeys.values()].sort((a, b) => a.storey.localeCompare(b.storey, "pt-BR", { numeric: true })),
    byType: [...types.values()].sort((a, b) => b.concreteM3 - a.concreteM3),
  };
}

// ─── Conferência do aço: declarado (Eberick) × medido (barras 3D) ──────────

export interface SteelCheckRow {
  diameterMm: number;
  declaredKg: number | null;
  /** Massa das barras 3D, sem perdas. */
  measuredKg: number | null;
  /** Massa das barras 3D com o fator de perdas aplicado (comparável ao declarado). */
  measuredWithLossKg: number | null;
  diffKg: number | null;
  diffPct: number | null;
  ok: boolean | null;
}

/**
 * Acréscimo de perdas que o Eberick soma ao peso de aço dos quantitativos (10 %). Conferido nos
 * arquivos de teste: o declarado é 1,10 × a massa das barras nas bitolas exportadas por completo.
 */
export const EBERICK_STEEL_LOSS = 1.1;

export function crossCheckSteel(
  declared: ReadonlyMap<number, number>,
  measured: ReadonlyMap<number, number>,
  tolerancePct = 3,
  lossFactor = EBERICK_STEEL_LOSS,
): SteelCheckRow[] {
  const keys = [...new Set([...declared.keys(), ...measured.keys()])].sort((a, b) => a - b);
  return keys.map((d) => {
    const dec = declared.get(d) ?? null;
    const mea = measured.get(d) ?? null;
    const withLoss = mea === null ? null : mea * lossFactor;
    const diff = dec !== null && withLoss !== null ? withLoss - dec : null;
    const pct = diff !== null && dec ? (diff / dec) * 100 : null;
    return { diameterMm: d, declaredKg: dec, measuredKg: mea, measuredWithLossKg: withLoss, diffKg: diff, diffPct: pct, ok: pct === null ? null : Math.abs(pct) <= tolerancePct };
  });
}
/** Arredonda o diâmetro (mm) para a bitola comercial mais próxima (agrupa 9.9999 e 10). */
export function normalizeDiameter(mm: number): number {
  const commercial = [4.2, 5, 6.3, 8, 10, 12.5, 16, 20, 22, 25, 32, 40];
  const best = commercial.reduce((a, b) => (Math.abs(b - mm) < Math.abs(a - mm) ? b : a));
  return Math.abs(best - mm) <= 0.15 ? best : Math.round(mm * 10) / 10;
}

// ─── Armaduras: nomes do Eberick ───────────────────────────────────────────

/**
 * O Eberick nomeia cada barra como "<elemento> - <função>", ex.: "CN0-1 - Estribo",
 * "LN1-5 - Inferior X". O prefixo é o nome do elemento hospedeiro.
 */
export function splitBarName(name: string | null): { host: string | null; role: string | null } {
  if (!name) return { host: null, role: null };
  const i = name.indexOf(" - ");
  if (i <= 0) return { host: null, role: null };
  return { host: name.slice(0, i).trim() || null, role: name.slice(i + 3).trim() || null };
}

/** Classifica a função da barra em famílias legíveis. */
export function roleFamily(role: string | null): string {
  if (!role) return "(sem função)";
  const r = fold(role);
  if (/estribo|grampo|gancho|cinta/.test(r)) return "Estribos e grampos";
  if (/negativ|superior|sup\b/.test(r)) return "Superiores / negativas";
  if (/positiv|inferior|inf\b/.test(r)) return "Inferiores / positivas";
  if (/longitudinal|princip|vertical|pilar/.test(r)) return "Longitudinais";
  if (/pele|lateral/.test(r)) return "Armadura de pele";
  if (/espera|arranque/.test(r)) return "Esperas";
  if (/puncao|cisalh/.test(r)) return "Punção / cisalhamento";
  if (/distribu|malha|tela/.test(r)) return "Distribuição / malha";
  return role;
}

/** Info do Eberick a partir da varredura textual (para decidir se o arquivo veio do Eberick). */
export function isEberickApplication(name: string | null | undefined, system?: string | null): boolean {
  return /eberick/i.test(`${name ?? ""} ${system ?? ""}`);
}
