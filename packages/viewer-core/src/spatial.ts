/**
 * Árvore espacial do modelo: Projeto → Terreno → Edifício → Pavimento → Elementos.
 *
 * O Fragments entrega a árvore intercalando "nós de categoria" (sem localId) e "nós de item"
 * (sem categoria). Aqui fundimos os dois num único nó por elemento, com categoria e nome,
 * que é como um engenheiro espera ler a estrutura.
 */

export interface RawSpatialItem {
  category: string | null;
  localId: number | null;
  children?: RawSpatialItem[];
}

export interface SpatialNode {
  category: string | null;
  localId: number | null;
  name: string | null;
  children: SpatialNode[];
}

export function collectLocalIds(raw: RawSpatialItem, out: number[] = []): number[] {
  if (raw.localId !== null) out.push(raw.localId);
  for (const c of raw.children ?? []) collectLocalIds(c, out);
  return out;
}

export function normalizeSpatialTree(
  raw: RawSpatialItem,
  names: ReadonlyMap<number, string>,
  inheritedCategory: string | null = null,
): SpatialNode[] {
  const children = raw.children ?? [];
  if (raw.localId === null) {
    // Nó de categoria: repassa a categoria aos itens filhos.
    return children.flatMap((c) => normalizeSpatialTree(c, names, raw.category ?? inheritedCategory));
  }
  return [
    {
      category: raw.category ?? inheritedCategory,
      localId: raw.localId,
      name: names.get(raw.localId) ?? null,
      children: children.flatMap((c) => normalizeSpatialTree(c, names, null)),
    },
  ];
}
