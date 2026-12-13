import { describe, expect, it } from "vitest";
import { inferHosts, rebarDesignation, summarizeRebars, type BoxLike, type RebarRecord } from "../src/rebar";

const box = (min: [number, number, number], max: [number, number, number]): BoxLike => ({ min: { x: min[0], y: min[1], z: min[2] }, max: { x: max[0], y: max[1], z: max[2] } });

describe("rebarDesignation", () => {
  it("extrai a designação do tipo de barra", () => {
    expect(rebarDesignation("Rebar Bar:16M", "Structural Rebar : Rebar Bar : 16M : Shape M_T1: 1")).toBe("16M");
    expect(rebarDesignation(null, "Barra Ø10")).toBe("Barra Ø10");
    expect(rebarDesignation(null, null)).toBe("(sem designação)");
  });
});

describe("inferHosts", () => {
  it("escolhe o menor elemento cuja caixa contém a barra e classifica a confiança", () => {
    const hosts = [
      { localId: 100, box: box([0, 0, 0], [10, 10, 1]) }, // laje grande
      { localId: 200, box: box([2, 2, 0], [3, 3, 1]) }, // pilar dentro da laje
    ];
    const r = inferHosts(
      [
        { localId: 1, box: box([2.2, 2.2, 0.1], [2.8, 2.8, 0.9]) }, // dentro do pilar
        { localId: 2, box: box([5, 5, 0.2], [6, 6, 0.4]) }, // só na laje
        { localId: 3, box: box([9.5, 5, 0.2], [10.5, 5.1, 0.4]) }, // sai da laje: centro dentro
        { localId: 4, box: box([50, 50, 50], [51, 51, 51]) }, // fora de tudo
      ],
      hosts,
    );
    expect(r.get(1)).toEqual({ host: 200, confidence: "contida" });
    expect(r.get(2)).toEqual({ host: 100, confidence: "contida" });
    expect(r.get(3)).toEqual({ host: 100, confidence: "centro" });
    expect(r.get(4)).toEqual({ host: null, confidence: "nenhum" });
  });
});

describe("summarizeRebars", () => {
  it("calcula massa = π·r²·L·ρ e agrupa por designação, pavimento e hospedeiro", () => {
    const bars: RebarRecord[] = [
      { localId: 1, guid: "a", designation: "16M", radiusM: 0.00795, lengthM: 2, storey: "Térreo", hostLabel: "Viga V1", hostCategory: "IFCBEAM", material: "Grade 420" },
      { localId: 2, guid: "b", designation: "16M", radiusM: 0.00795, lengthM: 1, storey: "Térreo", hostLabel: "Viga V1", hostCategory: "IFCBEAM", material: "Grade 420" },
      { localId: 3, guid: "c", designation: "10M", radiusM: 0.005, lengthM: 4, storey: "1º", hostLabel: null, hostCategory: null, material: null },
      { localId: 4, guid: "d", designation: "10M", radiusM: null, lengthM: 4, storey: "1º", hostLabel: null, hostCategory: null, material: null },
    ];
    const s = summarizeRebars(bars, 7850);
    const m16 = Math.PI * 0.00795 ** 2 * 3 * 7850;
    const m10 = Math.PI * 0.005 ** 2 * 4 * 7850;
    expect(s.count).toBe(4);
    expect(s.totalLengthM).toBe(11);
    expect(s.totalMassKg).toBeCloseTo(m16 + m10, 6);
    expect(s.withoutRadius).toBe(1);
    expect(s.byDesignation.map((g) => [g.key, g.count, g.lengthM])).toEqual([["16M", 2, 3], ["10M", 2, 8]]);
    expect(s.byDesignation[0]!.diameterMm).toBeCloseTo(15.9, 6);
    expect(s.byDesignation[0]!.massKg).toBeCloseTo(m16, 6);
    expect(s.byStorey.map((g) => g.key)).toEqual(["Térreo", "1º"]);
    expect(s.byHost.map((g) => [g.key, g.count])).toEqual([["Viga V1", 2], ["(hospedeiro não identificado)", 2]]);
    expect(s.byHostCategory.map((g) => g.key)).toEqual(["IFCBEAM", "(não identificado)"]);
    expect(s.byMaterial.map((g) => g.key)).toEqual(["Grade 420", "(material não informado)"]);
  });
});
