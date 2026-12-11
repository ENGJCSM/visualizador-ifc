/**
 * Fase larga da detecção de conflitos.
 *
 * Analogia: antes de verificar se dois carros bateram, conferimos se estão na mesma rua.
 * Cada elemento é reduzido à sua caixa envolvente alinhada aos eixos (AABB) e só os pares
 * cujas caixas se tocam seguem para o teste exato (fase fina, triângulo contra triângulo).
 *
 * Algoritmo: "sweep and prune" no eixo X, O((n + k) log n) em vez de O(n·m) da força bruta.
 */

export type Vec3 = readonly [number, number, number];

export interface ClashBox {
  /** Identificador estável do elemento (ex.: `${modelId}:${localId}` ou o GlobalId IFC). */
  id: string;
  min: Vec3;
  max: Vec3;
}

/**
 * Indica se duas caixas se sobrepõem considerando uma margem `m` (metros):
 * - `m > 0`  folga mínima: caixas a menos de `m` uma da outra contam como conflito;
 * - `m = 0`  conflito físico (contato ou interpenetração);
 * - `m < 0`  tolerância: interpenetrações de até `|m|` são ignoradas.
 */
export function boxesOverlap(a: ClashBox, b: ClashBox, m: number): boolean {
  for (let k = 0; k < 3; k++) {
    if (a.min[k]! > b.max[k]! + m || b.min[k]! > a.max[k]! + m) return false;
  }
  return true;
}

interface SweepEntry {
  box: ClashBox;
  index: number;
  set: 0 | 1;
  start: number;
  end: number;
}

/**
 * Retorna os pares (a de A, b de B) cujas caixas se sobrepõem com a margem `m`.
 * Se `A` e `B` forem o mesmo array (verificação de um grupo contra si mesmo),
 * cada par aparece uma única vez e nenhum elemento é comparado consigo mesmo.
 */
export function findCandidatePairs(
  A: readonly ClashBox[],
  B: readonly ClashBox[],
  m: number,
): Array<[ClashBox, ClashBox]> {
  const selfCheck = A === B;
  const entries: SweepEntry[] = [];
  const push = (list: readonly ClashBox[], set: 0 | 1) =>
    list.forEach((box, index) => entries.push({ box, index, set, start: box.min[0], end: box.max[0] + m }));

  push(A, 0);
  if (!selfCheck) push(B, 1);
  entries.sort((p, q) => p.start - q.start);

  const out: Array<[ClashBox, ClashBox]> = [];
  const active: [SweepEntry[], SweepEntry[]] = [[], []];

  for (const cur of entries) {
    for (const list of active) {
      // Remove do conjunto ativo quem já ficou para trás no eixo X.
      let w = 0;
      for (const e of list) if (e.end >= cur.start) list[w++] = e;
      list.length = w;
    }

    const others = selfCheck ? active[0] : active[cur.set === 0 ? 1 : 0];
    for (const o of others) {
      if (!boxesOverlap(cur.box, o.box, m)) continue;
      if (selfCheck) {
        if (cur.box.id === o.box.id) continue;
        out.push(o.index < cur.index ? [o.box, cur.box] : [cur.box, o.box]);
      } else {
        out.push(cur.set === 0 ? [cur.box, o.box] : [o.box, cur.box]);
      }
    }
    active[selfCheck ? 0 : cur.set].push(cur);
  }
  return out;
}
