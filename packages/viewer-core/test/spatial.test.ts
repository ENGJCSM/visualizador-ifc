import { describe, expect, it } from "vitest";
import { normalizeSpatialTree } from "../src/spatial";

describe("normalizeSpatialTree", () => {
  it("funde nós de categoria com seus itens e aplica nomes", () => {
    // Formato do Fragments: nós de categoria (localId null) agrupam itens (category null).
    const raw = {
      category: "IFCPROJECT",
      localId: null,
      children: [
        {
          category: null,
          localId: 27,
          children: [
            {
              category: "IFCBUILDINGSTOREY",
              localId: null,
              children: [
                { category: null, localId: 100, children: [{ category: "IFCWALL", localId: null, children: [{ category: null, localId: 501 }, { category: null, localId: 502 }] }] },
                { category: null, localId: 101 },
              ],
            },
          ],
        },
      ],
    };
    const names = new Map<number, string>([[27, "Projeto"], [100, "Térreo"], [501, "Parede A"]]);

    expect(normalizeSpatialTree(raw, names)).toEqual([
      {
        category: "IFCPROJECT",
        localId: 27,
        name: "Projeto",
        children: [
          {
            category: "IFCBUILDINGSTOREY",
            localId: 100,
            name: "Térreo",
            children: [
              { category: "IFCWALL", localId: 501, name: "Parede A", children: [] },
              { category: "IFCWALL", localId: 502, name: null, children: [] },
            ],
          },
          { category: "IFCBUILDINGSTOREY", localId: 101, name: null, children: [] },
        ],
      },
    ]);
  });

  it("coleta todos os localIds para buscar nomes", async () => {
    const { collectLocalIds } = await import("../src/spatial");
    const raw = { category: "A", localId: null, children: [{ category: null, localId: 1, children: [{ category: null, localId: 2 }] }] };
    expect(collectLocalIds(raw)).toEqual([1, 2]);
  });
});
