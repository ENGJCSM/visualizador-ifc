import { describe, expect, it } from "vitest";
import { buildPropertiesTable, toCsv } from "../src/table";
import type { ElementProperties } from "../src/properties";

const el = (name: string, extra: Array<[string, string, unknown]>): ElementProperties => ({
  category: "IFCWALL",
  guid: `g-${name}`,
  name,
  groups: [
    { name: "Atributos", kind: "attributes", properties: [{ name: "Name", value: name }] },
    ...Object.entries(
      extra.reduce<Record<string, Array<{ name: string; value: unknown }>>>((acc, [g, n, v]) => {
        (acc[g] ??= []).push({ name: n, value: v });
        return acc;
      }, {}),
    ).map(([g, properties]) => ({ name: g, kind: "pset" as const, properties })),
  ],
});

describe("buildPropertiesTable", () => {
  it("une colunas de todos os elementos, na ordem em que aparecem", () => {
    const t = buildPropertiesTable([
      el("P1", [["Pset_WallCommon", "IsExternal", true]]),
      el("P2", [["Qto", "Length", 5.2], ["Pset_WallCommon", "IsExternal", false]]),
    ]);
    expect(t.header).toEqual(["GlobalId", "Classe", "Nome", "Atributos.Name", "Pset_WallCommon.IsExternal", "Qto.Length"]);
    expect(t.rows).toEqual([
      ["g-P1", "IFCWALL", "P1", "P1", true, null],
      ["g-P2", "IFCWALL", "P2", "P2", false, 5.2],
    ]);
  });
});

describe("toCsv", () => {
  it("usa ponto e vírgula, vírgula decimal e BOM para abrir direto no Excel em português", () => {
    const csv = toCsv({ header: ["A", "B", "C", "D"], rows: [["x;y", 1.5, true, null], ['diz "oi"', 2, false, undefined]] });
    expect(csv).toBe('﻿A;B;C;D\r\n"x;y";1,5;Sim;\r\n"diz ""oi""";2;Não;\r\n');
  });
});
