/**
 * Tabela de propriedades para exportação (quantitativos, conferência de dados).
 * Cada linha é um elemento; cada coluna, "Grupo.Propriedade".
 */
import type { ElementProperties } from "./properties";

export interface Table {
  header: string[];
  rows: unknown[][];
}

export function buildPropertiesTable(elements: readonly ElementProperties[]): Table {
  const fixed = ["GlobalId", "Classe", "Nome"];
  const columns = new Map<string, number>();
  const records = elements.map((e) => {
    const rec = new Map<string, unknown>();
    for (const g of e.groups) {
      for (const p of g.properties) {
        const col = `${g.name}.${p.name}`;
        if (!columns.has(col)) columns.set(col, columns.size);
        rec.set(col, p.value);
      }
    }
    return { e, rec };
  });
  const dyn = [...columns.keys()];
  return {
    header: [...fixed, ...dyn],
    rows: records.map(({ e, rec }) => [e.guid, e.category, e.name, ...dyn.map((c) => (rec.has(c) ? rec.get(c) : null))]),
  };
}

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (typeof v === "number") return String(v).replace(".", ",");
  const s = String(v);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV no padrão do Excel em português: separador ";", vírgula decimal, UTF-8 com BOM. */
export function toCsv(t: Table): string {
  const lines = [t.header, ...t.rows].map((r) => r.map(cell).join(";"));
  return "﻿" + lines.map((l) => l + "\r\n").join("");
}
