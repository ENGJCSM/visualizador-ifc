/**
 * Extração das malhas trianguladas de um IFC com o web-ifc, já posicionadas e em metros.
 * Usada pelas vistas de renderização avançada (Armaduras 3D em Three.js e Babylon.js), que
 * montam suas próprias cenas, independentes do visualizador principal.
 */
import * as WEBIFC from "web-ifc";
import { decodeIfcString } from "./ifc-text";

export interface ExtractOptions {
  /** Classes IFC a extrair (ex.: ["IFCREINFORCINGBAR"]). Ausente = todos os produtos. */
  classes?: string[];
  /** Segmentos para aproximar círculos (padrão do web-ifc: 12). Mais = barras mais redondas. */
  circleSegments?: number;
  onProgress?: (done: number, total: number) => void;
}

export interface ExtractedMesh {
  expressID: number;
  guid: string | null;
  ifcClass: string;
  name: string | null;
  /** RGBA de 0 a 1, do estilo do IFC. */
  color: [number, number, number, number];
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}

export interface ExtractedScene {
  meshes: ExtractedMesh[];
  min: [number, number, number];
  max: [number, number, number];
  triangles: number;
}

/** Aplica uma matriz 4×4 (coluna-maior) a posições e normais intercaladas [x,y,z,nx,ny,nz]. */
export function transformInterleaved(v: Float32Array, m: ArrayLike<number>): { positions: Float32Array; normals: Float32Array } {
  const n = v.length / 6;
  const positions = new Float32Array(n * 3);
  const normals = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = v[i * 6]!, y = v[i * 6 + 1]!, z = v[i * 6 + 2]!;
    const nx = v[i * 6 + 3]!, ny = v[i * 6 + 4]!, nz = v[i * 6 + 5]!;
    positions[i * 3] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]!;
    positions[i * 3 + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]!;
    positions[i * 3 + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
    let a = m[0]! * nx + m[4]! * ny + m[8]! * nz;
    let b = m[1]! * nx + m[5]! * ny + m[9]! * nz;
    let c = m[2]! * nx + m[6]! * ny + m[10]! * nz;
    const len = Math.hypot(a, b, c) || 1;
    a /= len;
    b /= len;
    c /= len;
    normals[i * 3] = a;
    normals[i * 3 + 1] = b;
    normals[i * 3 + 2] = c;
  }
  return { positions, normals };
}

export function extractMeshes(api: WEBIFC.IfcAPI, bytes: Uint8Array, opts: ExtractOptions = {}): ExtractedScene {
  const settings: WEBIFC.LoaderSettings = { COORDINATE_TO_ORIGIN: true };
  if (opts.circleSegments) settings.CIRCLE_SEGMENTS = opts.circleSegments;
  const mid = api.OpenModel(bytes, settings);
  const meshes: ExtractedMesh[] = [];
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;
  const info = new Map<number, { guid: string | null; name: string | null; ifcClass: string }>();
  const describe = (id: number) => {
    let d = info.get(id);
    if (!d) {
      const l = api.GetLine(mid, id, false) as Record<string, { value?: unknown } | undefined>;
      const code = api.GetLineType(mid, id);
      const s = (v: unknown) => (typeof v === "string" && v ? decodeIfcString(v) : null);
      d = { guid: s(l.GlobalId?.value), name: s(l.Name?.value), ifcClass: (api.GetNameFromTypeCode(code) ?? "").toUpperCase() };
      info.set(id, d);
    }
    return d;
  };
  try {
    const onMesh = (mesh: WEBIFC.FlatMesh, index: number, total: number) => {
      const d = describe(mesh.expressID);
      const geoms = mesh.geometries;
      for (let g = 0; g < geoms.size(); g++) {
        const pg = geoms.get(g);
        const geom = api.GetGeometry(mid, pg.geometryExpressID);
        const verts = api.GetVertexArray(geom.GetVertexData(), geom.GetVertexDataSize());
        const idx = api.GetIndexArray(geom.GetIndexData(), geom.GetIndexDataSize());
        if (verts.length && idx.length) {
          const { positions, normals } = transformInterleaved(verts, pg.flatTransformation);
          for (let i = 0; i < positions.length; i += 3) {
            for (let k = 0; k < 3; k++) {
              const v = positions[i + k]!;
              if (v < min[k]!) min[k] = v;
              if (v > max[k]!) max[k] = v;
            }
          }
          triangles += idx.length / 3;
          meshes.push({
            expressID: mesh.expressID,
            guid: d.guid,
            ifcClass: d.ifcClass,
            name: d.name,
            color: [pg.color.x, pg.color.y, pg.color.z, pg.color.w],
            positions,
            normals,
            indices: new Uint32Array(idx),
          });
        }
        geom.delete();
      }
      if (index % 200 === 0) opts.onProgress?.(index + 1, total);
    };
    if (opts.classes?.length) {
      const ids: number[] = [];
      for (const name of opts.classes) {
        const code = (WEBIFC as unknown as Record<string, number>)[name.toUpperCase()];
        if (typeof code !== "number") continue;
        const v = api.GetLineIDsWithType(mid, code, true);
        for (let i = 0; i < v.size(); i++) ids.push(v.get(i));
      }
      if (ids.length) api.StreamMeshes(mid, ids, onMesh, true);
    } else {
      api.StreamAllMeshes(mid, onMesh, true);
    }
  } finally {
    api.CloseModel(mid);
  }
  return { meshes, min, max, triangles };
}
