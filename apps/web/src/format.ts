export const fmtNumber = (v: number, digits = 4) => v.toLocaleString("pt-BR", { maximumFractionDigits: digits });

export const fmtValue = (v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : fmtNumber(v);
  return String(v);
};

const SPATIAL_PT: Record<string, string> = {
  IFCPROJECT: "Projeto",
  IFCSITE: "Terreno",
  IFCBUILDING: "Edifício",
  IFCBUILDINGSTOREY: "Pavimento",
  IFCSPACE: "Ambiente",
};

export const classLabel = (c: string | null) => (c ? SPATIAL_PT[c] ?? c.replace(/^IFC/, "") : "—");

/** Número com casas decimais fixas (ex.: cotas e alturas em metros). */
export const fmtFixed = (v: number, digits = 2) => v.toLocaleString("pt-BR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
