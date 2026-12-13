/**
 * Armaduras (IfcReinforcingBar): designação, diâmetro, comprimento, massa, pavimento,
 * material e elemento hospedeiro.
 *
 * Fontes, em ordem de confiabilidade:
 *  - raio: IfcSweptDiskSolid.Radius da geometria da própria barra (ou NominalDiameter, se houver);
 *  - comprimento: atributo BarLength (IFC4) ou propriedade de comprimento do Pset;
 *  - massa: π·r²·L·ρ, com ρ do aço = 7.850 kg/m³ (valor de referência, informado no relatório);
 *  - hospedeiro: o IFC raramente traz a relação; inferimos geometricamente (menor elemento
 *    estrutural cuja caixa envolvente contém a barra) e informamos a confiança.
 */

export interface Vec { x: number; y: number; z: number }
export interface BoxLike { min: Vec; max: Vec }

export function rebarDesignation(objectType: string | null, name: string | null): string {
  if (objectType) {
    const last = objectType.split(":").pop()!.trim();
    if (last) return last;
  }
  return name?.trim() || "(sem designação)";
}

/** "declarada": relação do IFC ou nome do elemento no próprio nome da barra (padrão Eberick). */
export type HostConfidence = "declarada" | "contida" | "centro" | "nenhum";

/** Tipo de armadura (classe IFC). */
export type ReinforcementKind = "barra" | "tela" | "cabo" | "ancoragem";

export const KIND_BY_CLASS: Record<string, ReinforcementKind> = {
  IFCREINFORCINGBAR: "barra",
  IFCREINFORCINGMESH: "tela",
  IFCTENDON: "cabo",
  IFCTENDONANCHOR: "ancoragem",
};

// ─── Geometria das diretrizes (comprimento real da barra, inclusive dobras e curvas) ──

export type P3 = readonly [number, number, number];

export const dist3 = (a: P3, b: P3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function polylineLength(points: readonly P3[]): number {
  let L = 0;
  for (let i = 1; i < points.length; i++) L += dist3(points[i - 1]!, points[i]!);
  return L;
}

/** Comprimento do arco que passa por três pontos (início, meio, fim), como no IfcArcIndex. */
export function arcLength3(a: P3, b: P3, c: P3): number {
  const ab = dist3(a, b);
  const bc = dist3(b, c);
  const ca = dist3(c, a);
  const s = (ab + bc + ca) / 2;
  const area = Math.sqrt(Math.max(0, s * (s - ab) * (s - bc) * (s - ca)));
  if (area < 1e-12) return ab + bc; // pontos colineares: é reta
  const R = (ab * bc * ca) / (4 * area);
  // ângulo central do arco a→c que passa por b
  const half = (chord: number) => 2 * Math.asin(Math.min(1, chord / (2 * R)));
  let theta = half(ab) + half(bc);
  if (theta > 2 * Math.PI) theta = 2 * Math.PI;
  return R * theta;
}

/** Comprimento de um arco de circunferência de raio R entre dois parâmetros angulares. */
export function circleArcLength(radius: number, t1: number, t2: number, angleToRad: number, sense = true): number {
  let d = (t2 - t1) * angleToRad;
  if (!sense) d = -d;
  while (d < 0) d += 2 * Math.PI;
  return radius * d;
}

/** Desenvolvimento retificado de uma barra (para a tabela de aço), em metros arredondados a 1 cm. */
export const roundCm = (m: number) => Math.round(m * 100) / 100;

const TOL = 0.02; // 2 cm de tolerância (cobrimento, arredondamentos)
const inside = (p: Vec, b: BoxLike, t: number) =>
  p.x >= b.min.x - t && p.x <= b.max.x + t && p.y >= b.min.y - t && p.y <= b.max.y + t && p.z >= b.min.z - t && p.z <= b.max.z + t;
const vol = (b: BoxLike) => Math.max(0, b.max.x - b.min.x) * Math.max(0, b.max.y - b.min.y) * Math.max(0, b.max.z - b.min.z);

export function inferHosts(
  bars: ReadonlyArray<{ localId: number; box: BoxLike }>,
  hosts: ReadonlyArray<{ localId: number; box: BoxLike }>,
): Map<number, { host: number | null; confidence: HostConfidence }> {
  const out = new Map<number, { host: number | null; confidence: HostConfidence }>();
  for (const bar of bars) {
    const c = { x: (bar.box.min.x + bar.box.max.x) / 2, y: (bar.box.min.y + bar.box.max.y) / 2, z: (bar.box.min.z + bar.box.max.z) / 2 };
    let best: { id: number; v: number; full: boolean } | null = null;
    for (const h of hosts) {
      if (!inside(c, h.box, TOL)) continue;
      const full = inside(bar.box.min, h.box, TOL) && inside(bar.box.max, h.box, TOL);
      const v = vol(h.box);
      // Preferimos quem contém a barra inteira; entre esses, o menor (o pilar dentro da laje).
      if (!best || (full && !best.full) || (full === best.full && v < best.v)) best = { id: h.localId, v, full };
    }
    out.set(bar.localId, best ? { host: best.id, confidence: best.full ? "contida" : "centro" } : { host: null, confidence: "nenhum" });
  }
  return out;
}

export interface RebarRecord {
  localId: number;
  guid: string | null;
  designation: string;
  radiusM: number | null;
  lengthM: number | null;
  storey: string | null;
  hostLabel: string | null;
  hostCategory: string | null;
  material: string | null;
  tag?: string | null;
  hostConfidence?: HostConfidence;
  hostGuid?: string | null;
  radiusSource?: string;
  lengthSource?: string;
  /** Barra, tela, cabo ou ancoragem. Ausente = barra. */
  kind?: ReinforcementKind;
  /** Função da barra (ex.: "Estribo", "Inferior X"), quando o arquivo informa. */
  role?: string | null;
  /** Volume de aço medido na geometria (Σ π·r²·L de cada sólido varrido), em m³. */
  volumeM3?: number | null;
  /** Como o hospedeiro foi identificado. */
  hostSource?: string;
}

export interface RebarGroup {
  key: string;
  count: number;
  lengthM: number;
  massKg: number;
  /** Diâmetro (mm), quando todas as barras do grupo têm o mesmo. */
  diameterMm: number | null;
  localIds: number[];
}

export interface RebarSummary {
  count: number;
  totalLengthM: number;
  totalMassKg: number;
  densityKgM3: number;
  withoutRadius: number;
  withoutLength: number;
  byDesignation: RebarGroup[];
  byStorey: RebarGroup[];
  byHost: RebarGroup[];
  byHostCategory: RebarGroup[];
  byMaterial: RebarGroup[];
  byRole: RebarGroup[];
  byKind: RebarGroup[];
  /** Massa medida por diâmetro (mm) → kg, para conferir com os quantitativos declarados. */
  massByDiameter: Map<number, number>;
}

export const massKg = (b: Pick<RebarRecord, "radiusM" | "lengthM"> & { volumeM3?: number | null }, density: number) =>
  b.volumeM3 != null ? b.volumeM3 * density : b.radiusM !== null && b.lengthM !== null ? Math.PI * b.radiusM ** 2 * b.lengthM * density : 0;

/** Diâmetro em mm, arredondado a 0,1 mm. */
export const diameterMmOf = (b: Pick<RebarRecord, "radiusM">) => (b.radiusM === null ? null : Math.round(b.radiusM * 20000) / 10);

// ─── Tabela de aço (lista de corte) ─────────────────────────────────────────

export interface ScheduleRow {
  position: string;
  host: string;
  diameterMm: number | null;
  role: string | null;
  quantity: number;
  unitLengthM: number | null;
  totalLengthM: number;
  massKg: number;
  localIds: number[];
}

/**
 * Agrupa barras idênticas (mesmo hospedeiro, diâmetro, função e comprimento a 1 cm) em
 * posições N1, N2… por hospedeiro, como a tabela de aço das pranchas.
 */
export function bendingSchedule(bars: readonly RebarRecord[], density = 7850): ScheduleRow[] {
  const groups = new Map<string, ScheduleRow>();
  for (const b of bars) {
    const host = b.hostLabel ?? "(sem hospedeiro)";
    const d = diameterMmOf(b);
    const L = b.lengthM === null ? null : roundCm(b.lengthM);
    const key = `${host}|${d}|${b.role ?? ""}|${L}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { position: "", host, diameterMm: d, role: b.role ?? null, quantity: 0, unitLengthM: L, totalLengthM: 0, massKg: 0, localIds: [] }));
    g.quantity++;
    g.totalLengthM += b.lengthM ?? 0;
    g.massKg += massKg(b, density);
    g.localIds.push(b.localId);
  }
  const rows = [...groups.values()].sort(
    (a, b) => a.host.localeCompare(b.host, "pt-BR", { numeric: true }) || (b.diameterMm ?? 0) - (a.diameterMm ?? 0) || (b.unitLengthM ?? 0) - (a.unitLengthM ?? 0),
  );
  const counter = new Map<string, number>();
  for (const r of rows) {
    const n = (counter.get(r.host) ?? 0) + 1;
    counter.set(r.host, n);
    r.position = `N${n}`;
    r.totalLengthM = Math.round(r.totalLengthM * 1e4) / 1e4;
  }
  return rows;
}

function group(bars: readonly RebarRecord[], keyOf: (b: RebarRecord) => string, density: number): RebarGroup[] {
  const map = new Map<string, RebarGroup & { radii: Set<number> }>();
  for (const b of bars) {
    const key = keyOf(b);
    let g = map.get(key);
    if (!g) map.set(key, (g = { key, count: 0, lengthM: 0, massKg: 0, diameterMm: null, localIds: [], radii: new Set() }));
    g.count++;
    g.lengthM += b.lengthM ?? 0;
    g.massKg += massKg(b, density);
    g.localIds.push(b.localId);
    if (b.radiusM !== null) g.radii.add(Math.round(b.radiusM * 1e7) / 1e7);
  }
  const unknown = (k: string) => k.startsWith("(");
  return [...map.values()]
    .map(({ radii, ...g }) => ({ ...g, lengthM: Math.round(g.lengthM * 1e6) / 1e6, diameterMm: radii.size === 1 ? [...radii][0]! * 2000 : null }))
    .sort((a, b) => Number(unknown(a.key)) - Number(unknown(b.key)) || b.massKg - a.massKg || b.count - a.count || a.key.localeCompare(b.key));
}

export function summarizeRebars(bars: readonly RebarRecord[], density = 7850): RebarSummary {
  return {
    count: bars.length,
    totalLengthM: Math.round(bars.reduce((s, b) => s + (b.lengthM ?? 0), 0) * 1e6) / 1e6,
    totalMassKg: bars.reduce((s, b) => s + massKg(b, density), 0),
    densityKgM3: density,
    withoutRadius: bars.filter((b) => b.radiusM === null).length,
    withoutLength: bars.filter((b) => b.lengthM === null).length,
    byDesignation: group(bars, (b) => b.designation, density),
    byStorey: group(bars, (b) => b.storey ?? "(sem pavimento)", density),
    byHost: group(bars, (b) => b.hostLabel ?? "(hospedeiro não identificado)", density),
    byHostCategory: group(bars, (b) => b.hostCategory ?? "(não identificado)", density),
    byMaterial: group(bars, (b) => b.material ?? "(material não informado)", density),
    byRole: group(bars, (b) => b.role ?? "(sem função)", density),
    byKind: group(bars, (b) => b.kind ?? "barra", density),
    massByDiameter: bars.reduce((m, b) => {
      const d = diameterMmOf(b);
      if (d !== null && (b.kind ?? "barra") === "barra") m.set(d, (m.get(d) ?? 0) + massKg(b, density));
      return m;
    }, new Map<number, number>()),
  };
}
