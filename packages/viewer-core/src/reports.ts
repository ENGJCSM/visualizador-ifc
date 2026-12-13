/**
 * Relatórios: unidades do projeto, pavimentos, quantitativos por classe e gráficos SVG.
 *
 * Regra de ouro: nenhum número é inventado. Tudo vem de atributos e propriedades do próprio
 * IFC, convertido para o SI com as unidades que o arquivo declara, e cada total informa de
 * qual propriedade saiu e quantos elementos de fato a possuíam.
 */
import type { ElementProperties } from "./properties";

type Raw = Record<string, unknown>;
const val = (item: Raw, key: string): unknown => {
  const v = item[key];
  return v && typeof v === "object" && "value" in v ? (v as { value: unknown }).value : undefined;
};
const round = (x: number, d = 6) => Math.round(x * 10 ** d) / 10 ** d;

// ─── Unidades ────────────────────────────────────────────────────────────────

export interface UnitInfo {
  /** Fator para converter um valor do arquivo para o SI (m, m², m³). */
  toSI: number;
  /** Rótulo da unidade declarada no arquivo. */
  label: string;
}

export interface ProjectUnits {
  length: UnitInfo;
  area: UnitInfo;
  volume: UnitInfo;
}

const SI_PREFIX: Record<string, number> = { KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6 };
const PREFIX_LABEL: Record<string, string> = { KILO: "k", HECTO: "h", DECA: "da", DECI: "d", CENTI: "c", MILLI: "m", MICRO: "µ" };
const CONVERSION: Record<string, UnitInfo> = {
  foot: { toSI: 0.3048, label: "ft" },
  inch: { toSI: 0.0254, label: "in" },
  yard: { toSI: 0.9144, label: "yd" },
  "square foot": { toSI: 0.09290304, label: "ft²" },
  "square inch": { toSI: 0.00064516, label: "in²" },
  "cubic foot": { toSI: 0.028316846592, label: "ft³" },
  "cubic inch": { toSI: 0.000016387064, label: "in³" },
};

/** Lê IfcSIUnit / IfcConversionBasedUnit. Sem declaração, assume o SI (m, m², m³). */
export function parseUnits(items: readonly Raw[]): ProjectUnits {
  const units: ProjectUnits = {
    length: { toSI: 1, label: "m" },
    area: { toSI: 1, label: "m²" },
    volume: { toSI: 1, label: "m³" },
  };
  const slot = { LENGTHUNIT: "length", AREAUNIT: "area", VOLUMEUNIT: "volume" } as const;
  const power = { length: 1, area: 2, volume: 3 } as const;
  const base = { length: "m", area: "m²", volume: "m³" } as const;
  for (const it of items) {
    const type = String(val(it, "UnitType") ?? "") as keyof typeof slot;
    const key = slot[type];
    if (!key) continue;
    const category = String(val(it, "_category") ?? "").toUpperCase();
    const name = String(val(it, "Name") ?? "");
    if (category === "IFCSIUNIT") {
      const prefix = String(val(it, "Prefix") ?? "");
      const f = SI_PREFIX[prefix] ?? 1;
      units[key] = { toSI: round(f ** power[key], 15), label: `${PREFIX_LABEL[prefix] ?? ""}${base[key]}` };
    } else if (category === "IFCCONVERSIONBASEDUNIT") {
      const conv = CONVERSION[name.toLowerCase().replace(/_/g, " ").trim()];
      if (conv) units[key] = conv;
    }
  }
  return units;
}

// ─── Pavimentos ──────────────────────────────────────────────────────────────

export interface RawStorey {
  localId: number;
  name: string;
  elevation: number | null;
}

export interface StoreyRow {
  localId: number;
  name: string;
  /** Cota do pavimento, em metros (atributo Elevation do IfcBuildingStorey). */
  elevationM: number | null;
  /** Altura piso a piso até o pavimento imediatamente acima, em metros. */
  heightM: number | null;
  elements: number;
}

/**
 * Monta a tabela de pavimentos. O importador do Fragments já entrega a cota em metros; se os
 * valores ainda estiverem na unidade do arquivo (cota acima de 500 com unidade submétrica),
 * convertemos com `lengthToSI`.
 */
export function buildStoreyTable(storeys: readonly RawStorey[], counts: ReadonlyMap<number, number>, lengthToSI: number): StoreyRow[] {
  const max = Math.max(0, ...storeys.map((s) => Math.abs(s.elevation ?? 0)));
  const scale = lengthToSI < 1 && max > 500 ? lengthToSI : 1;
  const rows = storeys
    .map((s) => ({
      localId: s.localId,
      name: s.name,
      elevationM: s.elevation === null ? null : round(s.elevation * scale, 3),
      heightM: null as number | null,
      elements: counts.get(s.localId) ?? 0,
    }))
    .sort((a, b) => (a.elevationM ?? Infinity) - (b.elevationM ?? Infinity));
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i]!.elevationM, b = rows[i + 1]!.elevationM;
    if (a !== null && b !== null) rows[i]!.heightM = round(b - a, 3);
  }
  return rows;
}

// ─── Quantitativos ───────────────────────────────────────────────────────────

export interface MeasureTotal {
  /** Soma convertida para o SI (m, m², m³). */
  total: number;
  /** Quantos elementos possuíam a propriedade usada. */
  withValue: number;
  /** "Grupo.Propriedade" de onde a soma saiu. */
  source: string;
}

export interface ClassSummary {
  category: string;
  count: number;
  volume: MeasureTotal | null;
  area: MeasureTotal | null;
  length: MeasureTotal | null;
}

type Kind = "volume" | "area" | "length";
const KIND_OF: Record<string, Kind> = {
  IFCVOLUMEMEASURE: "volume",
  VolumeValue: "volume",
  IFCAREAMEASURE: "area",
  AreaValue: "area",
  IFCLENGTHMEASURE: "length",
  IFCPOSITIVELENGTHMEASURE: "length",
  IFCNONNEGATIVELENGTHMEASURE: "length",
  LengthValue: "length",
};
/** Desempate entre propriedades com a mesma cobertura: a mais representativa primeiro. */
const PREFER: Record<Kind, RegExp[]> = {
  volume: [/net|neto|l[ií]quid/i],
  area: [/net|neto|l[ií]quid/i],
  length: [/^(length|longitud|comprimento)$/i, /length|longitud|comprimento/i],
};

/** Para comprimento só valem propriedades que de fato são comprimento (não altura, cota, perímetro). */
const LENGTH_NAME = /length|longitud|comprimento/i;

function rank(kind: Kind, key: string): number {
  const name = key.split(".").pop() ?? key;
  const i = PREFER[kind].findIndex((re) => re.test(name));
  return i === -1 ? PREFER[kind].length : i;
}

/**
 * Para cada classe IFC e cada grandeza, escolhe UMA propriedade (a presente no maior número
 * de elementos; no empate, a líquida/comprimento) e soma só ela, evitando contar duas vezes
 * o mesmo volume (ex.: GrossVolume + NetVolume).
 */
export function aggregateByClass(elements: readonly ElementProperties[], units: ProjectUnits): ClassSummary[] {
  const byClass = new Map<string, { count: number; acc: Record<Kind, Map<string, { sum: number; n: number }>> }>();
  for (const e of elements) {
    const cat = e.category ?? "(sem classe)";
    let c = byClass.get(cat);
    if (!c) byClass.set(cat, (c = { count: 0, acc: { volume: new Map(), area: new Map(), length: new Map() } }));
    c.count++;
    for (const g of e.groups) {
      if (g.kind === "attributes") continue;
      for (const p of g.properties) {
        const kind = p.type ? KIND_OF[p.type] : undefined;
        if (!kind || typeof p.value !== "number" || !Number.isFinite(p.value)) continue;
        if (kind === "length" && !LENGTH_NAME.test(p.name)) continue;
        const key = `${g.name}.${p.name}`;
        const m = c.acc[kind].get(key) ?? { sum: 0, n: 0 };
        m.sum += p.value;
        m.n++;
        c.acc[kind].set(key, m);
      }
    }
  }
  const pick = (kind: Kind, m: Map<string, { sum: number; n: number }>): MeasureTotal | null => {
    let best: [string, { sum: number; n: number }] | null = null;
    for (const entry of m) {
      if (!best || entry[1].n > best[1].n || (entry[1].n === best[1].n && rank(kind, entry[0]) < rank(kind, best[0]))) best = entry;
    }
    return best ? { total: round(best[1].sum * units[kind].toSI), withValue: best[1].n, source: best[0] } : null;
  };
  return [...byClass.entries()]
    .map(([category, c]) => ({
      category,
      count: c.count,
      volume: pick("volume", c.acc.volume),
      area: pick("area", c.acc.area),
      length: pick("length", c.acc.length),
    }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

// ─── Gráficos ────────────────────────────────────────────────────────────────

export interface BarDatum {
  label: string;
  value: number;
}

export interface BarChartOptions {
  title: string;
  data: readonly BarDatum[];
  theme: "light" | "dark";
  unit?: string;
  decimals?: number;
  width?: number;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const THEMES = {
  light: { text: "#191919", muted: "#666666", bar: "#257de0", rule: "#d9d9d9" },
  dark: { text: "#efefef", muted: "#9c9c9c", bar: "#338ced", rule: "#3a3a3a" },
};

/**
 * Barras horizontais de uma série (uma só cor, sem legenda), ordenadas como recebidas.
 * Cada barra tem dica (<title>) com rótulo e valor exatos.
 */
export function svgBarChart(o: BarChartOptions): string {
  const t = THEMES[o.theme];
  const W = o.width ?? 640, labelW = 190, valueW = 90, barH = 18, gap = 8, top = 34;
  const plotW = W - labelW - valueW;
  const max = Math.max(0, ...o.data.map((d) => d.value));
  const fmt = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: o.decimals ?? 0, minimumFractionDigits: o.decimals ?? 0 });
  const H = top + o.data.length * (barH + gap) + 6;
  const rows = o.data.map((d, i) => {
    const y = top + i * (barH + gap);
    const w = max > 0 ? Math.max((d.value / max) * plotW, d.value > 0 ? 4 : 0) : 0;
    const label = d.label.length > 28 ? d.label.slice(0, 27) + "…" : d.label;
    const value = `${fmt(d.value)}${o.unit ? " " + o.unit : ""}`;
    const bar =
      w > 0
        ? `<path class="bar" d="M${labelW} ${y}h${(w - 4).toFixed(2)}a4 4 0 0 1 4 4v${barH - 8}a4 4 0 0 1 -4 4h${(-(w - 4)).toFixed(2)}z" fill="${t.bar}"/>`
        : "";
    return (
      `<g><title>${esc(d.label)}: ${esc(value)}</title>` +
      `<rect x="0" y="${y - 3}" width="${W}" height="${barH + 6}" fill="transparent"/>` +
      `<text x="${labelW - 10}" y="${y + 13}" text-anchor="end" fill="${t.text}">${esc(label)}</text>` +
      bar +
      `<text x="${labelW + w + 6}" y="${y + 13}" fill="${t.muted}">${esc(value)}</text></g>`
    );
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(o.title)}" ` +
    `font-family="system-ui, Segoe UI, Roboto, sans-serif" font-size="12">` +
    `<text x="0" y="16" font-size="14" font-weight="600" fill="${t.text}">${esc(o.title)}</text>` +
    `<line x1="${labelW}" y1="${top - 6}" x2="${labelW}" y2="${H - 4}" stroke="${t.rule}"/>` +
    rows.join("") +
    `</svg>`
  );
}
