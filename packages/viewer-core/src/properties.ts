/**
 * Converte o formato bruto de dados de um elemento (ItemData do That Open Fragments)
 * numa "ficha técnica" simples de exibir: atributos diretos, conjuntos de propriedades
 * (Psets) e conjuntos de quantidades (Qtos).
 */

export interface PropertyRow {
  name: string;
  value: unknown;
  type?: string;
}

export interface PropertyGroup {
  name: string;
  kind: "attributes" | "pset" | "quantities";
  properties: PropertyRow[];
}

export interface ElementProperties {
  category: string | null;
  guid: string | null;
  name: string | null;
  groups: PropertyGroup[];
}

type Raw = Record<string, unknown>;

import { decodeIfcString } from "./ifc-text";

/** Textos do IFC podem vir com escapes STEP (\S\g = ç): decodificamos para exibir. */
const dec = (v: unknown): unknown => (typeof v === "string" ? decodeIfcString(v) : v);

const isAttr = (v: unknown): v is { value: unknown; type?: string } =>
  typeof v === "object" && v !== null && !Array.isArray(v) && "value" in v;

const attrValue = (item: Raw, key: string): unknown => {
  const v = item[key];
  return isAttr(v) ? v.value : undefined;
};

const QUANTITY_KEYS = ["LengthValue", "AreaValue", "VolumeValue", "CountValue", "WeightValue", "TimeValue"];

function readProperty(p: Raw): PropertyRow | null {
  const name = attrValue(p, "Name");
  if (typeof name !== "string") return null;
  const nominal = p.NominalValue;
  if (isAttr(nominal)) {
    const row: PropertyRow = { name: decodeIfcString(name), value: dec(nominal.value) };
    if (nominal.type) row.type = nominal.type;
    return row;
  }
  for (const key of QUANTITY_KEYS) {
    const q = p[key];
    if (isAttr(q)) return { name: decodeIfcString(name), value: q.value, type: key };
  }
  return null;
}

export function flattenItemData(item: Raw): ElementProperties {
  const attributes: PropertyRow[] = [];
  for (const [key, v] of Object.entries(item)) {
    if (key.startsWith("_") || !isAttr(v)) continue;
    attributes.push({ name: key, value: dec(v.value) });
  }

  const groups: PropertyGroup[] = [{ name: "Atributos", kind: "attributes", properties: attributes }];

  const definedBy = Array.isArray(item.IsDefinedBy) ? (item.IsDefinedBy as Raw[]) : [];
  for (const def of definedBy) {
    const category = String(attrValue(def, "_category") ?? "").toUpperCase();
    const isQto = category === "IFCELEMENTQUANTITY";
    const list = (isQto ? def.Quantities : def.HasProperties) as Raw[] | undefined;
    if (!Array.isArray(list)) continue;
    const properties = list.map(readProperty).filter((r): r is PropertyRow => r !== null);
    groups.push({
      name: decodeIfcString(String(attrValue(def, "Name") ?? (isQto ? "Quantidades" : "Propriedades"))),
      kind: isQto ? "quantities" : "pset",
      properties,
    });
  }

  const s = (v: unknown) => (typeof v === "string" ? decodeIfcString(v) : null);
  return {
    category: s(attrValue(item, "_category")),
    guid: s(attrValue(item, "_guid")),
    name: s(attrValue(item, "Name")),
    groups,
  };
}
