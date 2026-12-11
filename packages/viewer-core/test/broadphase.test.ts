import { describe, expect, it } from "vitest";
import { boxesOverlap, findCandidatePairs, type ClashBox } from "../src/clash/broadphase";

const box = (id: string, min: [number, number, number], max: [number, number, number]): ClashBox => ({ id, min, max });

describe("boxesOverlap", () => {
  it("detecta sobreposição e separação", () => {
    expect(boxesOverlap(box("a", [0, 0, 0], [1, 1, 1]), box("b", [0.5, 0.5, 0.5], [2, 2, 2]), 0)).toBe(true);
    expect(boxesOverlap(box("a", [0, 0, 0], [1, 1, 1]), box("b", [1.2, 0, 0], [2, 1, 1]), 0)).toBe(false);
  });

  it("folga positiva aproxima caixas separadas (verificação de distância mínima)", () => {
    expect(boxesOverlap(box("a", [0, 0, 0], [1, 1, 1]), box("b", [1.04, 0, 0], [2, 1, 1]), 0.05)).toBe(true);
  });

  it("tolerância negativa ignora toques rasos", () => {
    expect(boxesOverlap(box("a", [0, 0, 0], [1, 1, 1]), box("b", [0.99, 0, 0], [2, 1, 1]), -0.02)).toBe(false);
  });
});

describe("findCandidatePairs", () => {
  it("encontra exatamente os mesmos pares que a força bruta", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const make = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, i) => {
        const x = rand() * 100, y = rand() * 100, z = rand() * 30;
        const s = 0.2 + rand() * 4;
        return box(`${prefix}${i}`, [x, y, z], [x + s, y + rand() * 4, z + rand() * 2]);
      });
    const A = make("a", 400);
    const B = make("b", 500);

    for (const margin of [0, 0.1, -0.01]) {
      const fast = findCandidatePairs(A, B, margin).map(([a, b]) => `${a.id}|${b.id}`).sort();
      const brute: string[] = [];
      for (const a of A) for (const b of B) if (boxesOverlap(a, b, margin)) brute.push(`${a.id}|${b.id}`);
      brute.sort();
      expect(fast).toEqual(brute);
      expect(fast.length).toBeGreaterThan(0);
    }
  });

  it("ignora o par de um elemento consigo mesmo quando A e B se repetem", () => {
    const A = [box("x", [0, 0, 0], [1, 1, 1]), box("y", [0.5, 0, 0], [2, 1, 1])];
    const pairs = findCandidatePairs(A, A, 0).map(([a, b]) => `${a.id}|${b.id}`);
    expect(pairs).toEqual(["x|y"]);
  });
});
