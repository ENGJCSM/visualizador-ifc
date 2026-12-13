export const fmtNumber = (v: number, digits = 4) => v.toLocaleString("pt-BR", { maximumFractionDigits: digits });

export const fmtValue = (v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : fmtNumber(v);
  return String(v);
};

export const classLabel = (c: string | null) => (c ? c.replace(/^IFC/, "") : "—");
