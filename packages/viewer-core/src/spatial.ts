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

/** Classes que formam a "estrutura" do edifício, não elementos construtivos. */
const SPATIAL_CLASSES = new Set(["IFCPROJECT", "IFCSITE", "IFCBUILDING", "IFCBUILDINGSTOREY", "IFCFACILITY", "IFCFACILITYPART"]);

export interface CategoryGroup {
  category: string;
  localIds: number[];
}

/** Agrupa os elementos da árvore por classe IFC (para filtros de visibilidade e exportação). */
export function categoriesFromTree(nodes: readonly SpatialNode[]): CategoryGroup[] {
  const map = new Map<string, number[]>();
  const walk = (list: readonly SpatialNode[]) => {
    for (const node of list) {
      if (node.category && node.localId !== null && !SPATIAL_CLASSES.has(node.category)) {
        let ids = map.get(node.category);
        if (!ids) map.set(node.category, (ids = []));
        ids.push(node.localId);
      }
      walk(node.children);
    }
  };
  walk(nodes);
  return [...map.entries()]
    .map(([category, localIds]) => ({ category, localIds }))
    .sort((a, b) => b.localIds.length - a.localIds.length || a.category.localeCompare(b.category));
}

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Busca por nome ou classe, insensível a acentos e maiúsculas. */
export function searchTree(nodes: readonly SpatialNode[], query: string, limit = 200): SpatialNode[] {
  const q = fold(query.trim());
  if (!q) return [];
  const out: SpatialNode[] = [];
  const walk = (list: readonly SpatialNode[]): boolean => {
    for (const node of list) {
      if (out.length >= limit) return false;
      const name = node.name ? fold(node.name) : "";
      const cls = node.category ? fold(node.category.replace(/^IFC/, "")) : "";
      if (node.localId !== null && (name.includes(q) || cls.includes(q))) out.push(node);
      if (!walk(node.children)) return false;
    }
    return true;
  };
  walk(nodes);
  return out;
}

/** Todos os localIds abaixo de um nó (sem o próprio nó), em pré-ordem. */
export function descendantIds(node: SpatialNode, out: number[] = []): number[] {
  for (const c of node.children) {
    if (c.localId !== null) out.push(c.localId);
    descendantIds(c, out);
  }
  return out;
}

/** Procura um nó pelo localId. */
export function findNode(nodes: readonly SpatialNode[], localId: number): SpatialNode | null {
  for (const n of nodes) {
    if (n.localId === localId) return n;
    const hit = findNode(n.children, localId);
    if (hit) return hit;
  }
  return null;
}
