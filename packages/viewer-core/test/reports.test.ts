import { describe, expect, it } from "vitest";
import { aggregateByClass, buildStoreyTable, parseUnits, svgBarChart } from "../src/reports";
import type { ElementProperties } from "../src/properties";

const si = (UnitType: string, Name: string, Prefix?: string) => ({
  _category: { value: "IFCSIUNIT" },
  UnitType: { value: UnitType },
  Name: { value: Name },
  ...(Prefix ? { Prefix: { value: Prefix } } : {}),
});

describe("parseUnits", () => {
  it("lê milímetro, m² e m³ (caso típico do Revit)", () => {
    const u = parseUnits([si("LENGTHUNIT", "METRE", "MILLI"), si("AREAUNIT", "SQUARE_METRE"), si("VOLUMEUNIT", "CUBIC_METRE")]);
    expect(u.length).toEqual({ toSI: 0.001, label: "mm" });
    expect(u.area).toEqual({ toSI: 1, label: "m²" });
    expect(u.volume).toEqual({ toSI: 1, label: "m³" });
  });

  it("converte unidades imperiais declaradas como IfcConversionBasedUnit", () => {
    const u = parseUnits([
      { _category: { value: "IFCCONVERSIONBASEDUNIT" }, UnitType: { value: "LENGTHUNIT" }, Name: { value: "FOOT" } },
      { _category: { value: "IFCCONVERSIONBASEDUNIT" }, UnitType: { value: "AREAUNIT" }, Name: { value: "square foot" } },
    ]);
    expect(u.length.toSI).toBeCloseTo(0.3048, 10);
    expect(u.area.toSI).toBeCloseTo(0.09290304, 10);
    expect(u.volume).toEqual({ toSI: 1, label: "m³" }); // ausente: padrão SI
  });
});

describe("buildStoreyTable", () => {
  it("ordena por cota e calcula a altura piso a piso; o último fica sem altura", () => {
    const rows = buildStoreyTable(
      [
        { localId: 51, name: "Roof", elevation: 11.4 },
        { localId: 36, name: "Sub Level", elevation: -2.5 },
        { localId: 39, name: "01 - Entry Level", elevation: 0 },
        { localId: 43, name: "02 - Floor", elevation: 3.800000000001158 },
      ],
      new Map([[36, 560], [39, 439]]),
      0.001,
    );
    expect(rows.map((r) => r.name)).toEqual(["Sub Level", "01 - Entry Level", "02 - Floor", "Roof"]);
    expect(rows.map((r) => r.elevationM)).toEqual([-2.5, 0, 3.8, 11.4]);
    expect(rows.map((r) => r.heightM)).toEqual([2.5, 3.8, 7.6, null]);
    expect(rows.map((r) => r.elements)).toEqual([560, 439, 0, 0]);
  });

  it("converte cotas que ainda estejam na unidade do arquivo (ex.: mm)", () => {
    const rows = buildStoreyTable([{ localId: 1, name: "T", elevation: 0 }, { localId: 2, name: "1º", elevation: 3000 }], new Map(), 0.001);
    expect(rows.map((r) => r.elevationM)).toEqual([0, 3]);
    expect(rows[0]!.heightM).toBe(3);
  });
});

const el = (category: string, props: Array<[string, string, number, string]>): ElementProperties => ({
  category,
  guid: null,
  name: null,
  groups: [
    {
      name: props[0]?.[0] ?? "x",
      kind: "pset",
      properties: props.map(([, name, value, type]) => ({ name, value, type })),
    },
  ],
});

describe("aggregateByClass", () => {
  it("soma volumes, áreas e comprimentos convertidos para SI e informa a origem", () => {
    const units = parseUnits([si("LENGTHUNIT", "METRE", "MILLI")]);
    const r = aggregateByClass(
      [
        el("IFCWALL", [["Dimensiones", "Volumen", 2, "IFCVOLUMEMEASURE"], ["Dimensiones", "Longitud", 8000, "IFCLENGTHMEASURE"]]),
        el("IFCWALL", [["Dimensiones", "Volumen", 3.5, "IFCVOLUMEMEASURE"], ["Dimensiones", "Longitud", 2000, "IFCLENGTHMEASURE"]]),
        el("IFCWALL", []),
        el("IFCSLAB", [["Dimensiones", "Area", 10, "IFCAREAMEASURE"]]),
      ],
      units,
    );
    const wall = r.find((c) => c.category === "IFCWALL")!;
    expect(wall.count).toBe(3);
    expect(wall.volume).toEqual({ total: 5.5, withValue: 2, source: "Dimensiones.Volumen" });
    expect(wall.length).toEqual({ total: 10, withValue: 2, source: "Dimensiones.Longitud" });
    expect(wall.area).toBeNull();
    expect(r.find((c) => c.category === "IFCSLAB")!.area).toEqual({ total: 10, withValue: 1, source: "Dimensiones.Area" });
    expect(r[0]!.category).toBe("IFCWALL"); // ordenado por quantidade
  });

  it("não trata altura, cota ou perímetro como comprimento", () => {
    const [slab] = aggregateByClass([el("IFCSLAB", [["Dimensiones", "Altura", -650, "IFCLENGTHMEASURE"], ["Dimensiones", "Perimetro", 9000, "IFCLENGTHMEASURE"]])], parseUnits([]));
    expect(slab!.length).toBeNull();
  });

  it("prefere a quantidade líquida (Net) e não soma duas propriedades do mesmo tipo", () => {
    const e: ElementProperties = {
      category: "IFCBEAM",
      guid: null,
      name: null,
      groups: [
        {
          name: "Qto_BeamBaseQuantities",
          kind: "quantities",
          properties: [
            { name: "GrossVolume", value: 2, type: "VolumeValue" },
            { name: "NetVolume", value: 1.5, type: "VolumeValue" },
          ],
        },
      ],
    };
    const [beam] = aggregateByClass([e, e], parseUnits([]));
    expect(beam!.volume).toEqual({ total: 3, withValue: 2, source: "Qto_BeamBaseQuantities.NetVolume" });
  });
});

describe("svgBarChart", () => {
  it("gera barras proporcionais com rótulo, valor e dica de acessibilidade", () => {
    const svg = svgBarChart({ title: "Elementos por classe", data: [{ label: "Viga", value: 300 }, { label: "Pilar", value: 150 }], theme: "light" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('role="img"');
    expect(svg).toContain("Viga");
    expect(svg).toContain(">300<");
    const widths = [...svg.matchAll(/<path class="bar" d="M[\d.]+ [\d.]+h([\d.]+)/g)].map((m) => Number(m[1]));
    expect(widths[0]! / widths[1]!).toBeCloseTo(2, 1);
  });

  it("escapa texto para não quebrar o SVG", () => {
    expect(svgBarChart({ title: "<x>", data: [{ label: "a&b", value: 1 }], theme: "dark" })).toContain("a&amp;b");
  });
});
