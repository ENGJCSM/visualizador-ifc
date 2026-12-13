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

export type HostConfidence = "contida" | "centro" | "nenhum";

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
}

export const massKg = (b: Pick<RebarRecord, "radiusM" | "lengthM">, density: number) =>
  b.radiusM !== null && b.lengthM !== null ? Math.PI * b.radiusM ** 2 * b.lengthM * density : 0;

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
  };
}
