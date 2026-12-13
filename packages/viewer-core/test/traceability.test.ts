import { describe, expect, it } from "vitest";
import { disciplineOf, materialsFrom, storeyIndex } from "../src/traceability";
import type { SpatialNode } from "../src/spatial";

describe("materialsFrom", () => {
  it("coleta nomes de IfcMaterial em associações diretas, listas e conjuntos de camadas, sem voltar pelas relações inversas", () => {
    const mat = (n: string) => ({ _category: { value: "IFCMATERIAL" }, Name: { value: n } });
    const steel = mat("Aço CA-50");
    (steel as Record<string, unknown>).AssociatedTo = [{ _category: { value: "IFCRELASSOCIATESMATERIAL" }, Other: [mat("NÃO DEVE APARECER")] }];
    const item = {
      HasAssociations: [
        steel,
        { _category: { value: "IFCMATERIALLIST" }, Materials: [mat("Concreto C30"), mat("Aço CA-50")] },
        {
          _category: { value: "IFCMATERIALLAYERSETUSAGE" },
          ForLayerSet: { _category: { value: "IFCMATERIALLAYERSET" }, MaterialLayers: [{ _category: { value: "IFCMATERIALLAYER" }, Material: mat("Reboco") }] },
        },
      ],
    };
    expect(materialsFrom(item)).toEqual(["Aço CA-50", "Concreto C30", "Reboco"]);
  });

  it("devolve lista vazia sem associação", () => {
    expect(materialsFrom({})).toEqual([]);
  });
});

describe("disciplineOf", () => {
  it("aplica as regras em ordem e informa o critério", () => {
    expect(disciplineOf("IFCBEAM", "x", false)).toEqual({ discipline: "Estrutura", criterion: "classe IFC estrutural" });
    expect(disciplineOf("IFCSLAB", "Floors : Floor", true)).toEqual({ discipline: "Estrutura", criterion: "LoadBearing = verdadeiro" });
    expect(disciplineOf("IFCSLAB", "Structural Foundations : Pile", null)).toEqual({ discipline: "Estrutura", criterion: "categoria estrutural no nome" });
    expect(disciplineOf("IFCSLAB", "Floors : Floor", null)).toEqual({ discipline: "Arquitetura", criterion: "classe IFC arquitetônica" });
    expect(disciplineOf("IFCDUCTSEGMENT", "Duto", null)).toEqual({ discipline: "Instalações", criterion: "classe IFC de instalações" });
    expect(disciplineOf("IFCELEMENTASSEMBLY", "Treliça", null)).toEqual({ discipline: "Outros", criterion: "sem regra para a classe" });
  });
});

describe("storeyIndex", () => {
  it("associa cada elemento ao pavimento ancestral na árvore", () => {
    const n = (category: string, localId: number, name: string | null, children: SpatialNode[] = []): SpatialNode => ({ category, localId, name, children });
    const tree = [n("IFCPROJECT", 1, "P", [n("IFCBUILDINGSTOREY", 2, "Térreo", [n("IFCELEMENTASSEMBLY", 5, null, [n("IFCMEMBER", 6, null)]), n("IFCWALL", 7, null)])])];
    const idx = storeyIndex(tree);
    expect(idx.get(6)).toEqual({ localId: 2, name: "Térreo" });
    expect(idx.get(7)).toEqual({ localId: 2, name: "Térreo" });
    expect(idx.get(1)).toBeUndefined();
  });
});

import { summarizeTraceability } from "../src/traceability";
describe("summarizeTraceability", () => {
  it("conta por disciplina, material e cruza pavimento × disciplina", () => {
    const r = summarizeTraceability([
      { discipline: "Estrutura", materials: ["Concreto"], storey: "Térreo" },
      { discipline: "Estrutura", materials: ["Concreto", "Aço"], storey: "1º" },
      { discipline: "Arquitetura", materials: [], storey: "Térreo" },
    ]);
    expect(r.byDiscipline).toEqual([{ key: "Estrutura", count: 2 }, { key: "Arquitetura", count: 1 }]);
    expect(r.byMaterial).toEqual([{ key: "Concreto", count: 2 }, { key: "Aço", count: 1 }, { key: "(sem material)", count: 1 }]);
    expect(r.matrix.get("Térreo")).toEqual(new Map([["Estrutura", 1], ["Arquitetura", 1]]));
    expect(r.storeys).toEqual(["Térreo", "1º"]);
  });
});
