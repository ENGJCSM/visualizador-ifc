import { describe, expect, it } from "vitest";
import { categoriesFromTree, searchTree, type SpatialNode } from "../src/spatial";

const n = (category: string, localId: number, name: string | null, children: SpatialNode[] = []): SpatialNode => ({ category, localId, name, children });

const tree = [
  n("IFCPROJECT", 1, "Escola", [
    n("IFCBUILDINGSTOREY", 2, "Térreo", [n("IFCWALL", 10, "Parede Básica"), n("IFCWALL", 11, "Parede Cortina"), n("IFCDOOR", 12, "Porta Corta-Fogo")]),
    n("IFCBUILDINGSTOREY", 3, "Cobertura", [n("IFCSLAB", 20, "Laje Impermeabilizada"), n("IFCWALL", 21, null)]),
  ]),
];

describe("categoriesFromTree", () => {
  it("agrupa elementos por classe, ignorando a estrutura espacial, em ordem decrescente de quantidade", () => {
    expect(categoriesFromTree(tree)).toEqual([
      { category: "IFCWALL", localIds: [10, 11, 21] },
      { category: "IFCDOOR", localIds: [12] },
      { category: "IFCSLAB", localIds: [20] },
    ]);
  });
});

describe("searchTree", () => {
  it("busca por nome ou classe, sem diferenciar acentos e maiúsculas", () => {
    expect(searchTree(tree, "terreo").map((m) => m.localId)).toEqual([2]);
    expect(searchTree(tree, "CORTA").map((m) => m.localId)).toEqual([12]);
    expect(searchTree(tree, "parede").map((m) => m.localId)).toEqual([10, 11]);
    expect(searchTree(tree, "slab").map((m) => m.localId)).toEqual([20]);
    expect(searchTree(tree, " ")).toEqual([]);
  });

  it("respeita o limite de resultados", () => {
    expect(searchTree(tree, "p", 2)).toHaveLength(2);
  });
});

import { descendantIds } from "../src/spatial";
describe("descendantIds", () => {
  it("lista todos os elementos abaixo de um nó, sem o próprio nó", () => {
    expect(descendantIds(tree[0]!.children[0]!)).toEqual([10, 11, 12]);
    expect(descendantIds(tree[0]!)).toEqual([2, 10, 11, 12, 3, 20, 21]);
  });
});
