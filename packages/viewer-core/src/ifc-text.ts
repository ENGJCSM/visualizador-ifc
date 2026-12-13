/**
 * Leitura textual (STEP / ISO 10303-21) do arquivo IFC, sem motor geométrico:
 * cabeçalho, aplicativo de origem, unidades realmente atribuídas ao projeto, contagem de
 * entidades e coerência entre o esquema declarado e o conteúdo.
 *
 * Funciona em fluxo (pedaços de texto), para não carregar arquivos de centenas de MB inteiros.
 */

/** Decodifica os escapes de texto do STEP: \S\x, \X\hh, \X2\hhhh…\X0\, \X4\hhhhhhhh…\X0\ e ''. */
export function decodeIfcString(s: string): string {
  if (!s || (s.indexOf("\\") < 0 && s.indexOf("''") < 0)) return s;
  return s
    .replace(/\\X2\\((?:[0-9A-Fa-f]{4})+)\\X0\\/g, (_, hex: string) => {
      let out = "";
      for (let i = 0; i < hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
      return out;
    })
    .replace(/\\X4\\((?:[0-9A-Fa-f]{8})+)\\X0\\/g, (_, hex: string) => {
      let out = "";
      for (let i = 0; i < hex.length; i += 8) out += String.fromCodePoint(parseInt(hex.slice(i, i + 8), 16));
      return out;
    })
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/''/g, "'");
}

export interface IfcHeader {
  description: string[];
  fileName: string | null;
  timeStamp: string | null;
  authors: string[];
  organizations: string[];
  preprocessor: string | null;
  originatingSystem: string | null;
  authorization: string | null;
  schema: string | null;
}

export interface IfcApplicationInfo {
  name: string | null;
  version: string | null;
  identifier: string | null;
  person: string | null;
}

export interface AssignedUnits {
  /** Fator para converter a unidade de comprimento do arquivo em metros. */
  lengthToSI: number | null;
  lengthLabel: string | null;
}

export interface SchemaCheck {
  declared: string | null;
  /** Indícios de que o conteúdo é de outro esquema (ex.: IFC4 em arquivo declarado IFC2X3). */
  warnings: string[];
}

export interface IfcTextScan {
  header: IfcHeader;
  application: IfcApplicationInfo;
  units: AssignedUnits;
  entityCounts: Map<string, number>;
  schema: SchemaCheck;
  totalEntities: number;
}

/** Entidades que só existem a partir do IFC4. */
const IFC4_ONLY = [
  "IFCINDEXEDPOLYCURVE",
  "IFCCARTESIANPOINTLIST3D",
  "IFCCARTESIANPOINTLIST2D",
  "IFCTRIANGULATEDFACESET",
  "IFCPOLYGONALFACESET",
  "IFCSWEPTDISKSOLIDPOLYGONAL",
  "IFCREINFORCINGBARTYPE",
  "IFCREINFORCINGMESHTYPE",
  "IFCTENDONTYPE",
  "IFCMAPCONVERSION",
  "IFCPROJECTEDCRS",
  "IFCMATERIALCONSTITUENTSET",
  "IFCMATERIALPROFILESET",
  "IFCRELDEFINESBYOBJECT",
  "IFCINDEXEDPOLYGONALFACE",
];

const SI_PREFIX: Record<string, number> = { KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6 };
const PREFIX_LABEL: Record<string, string> = { KILO: "k", HECTO: "h", DECA: "da", DECI: "d", CENTI: "c", MILLI: "m", MICRO: "µ" };

/** Separa os argumentos de primeiro nível de uma lista STEP (respeitando aspas e parênteses). */
export function splitStepArgs(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inStr = false;
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (inStr) {
      cur += c;
      if (c === "'") {
        if (s[i + 1] === "'") {
          cur += "'";
          i++;
        } else inStr = false;
      }
      continue;
    }
    if (c === "'") {
      inStr = true;
      cur += c;
    } else if (c === "(") {
      depth++;
      cur += c;
    } else if (c === ")") {
      depth--;
      cur += c;
    } else if (c === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  if (cur.trim() || out.length) out.push(cur.trim());
  return out;
}

const unquote = (v: string | undefined): string | null => {
  if (!v) return null;
  const m = /^'([\s\S]*)'$/.exec(v.trim());
  if (!m) return null;
  const d = decodeIfcString(m[1]!).trim();
  return d ? d : null;
};
const listOf = (v: string | undefined): string[] => {
  if (!v) return [];
  const m = /^\(([\s\S]*)\)$/.exec(v.trim());
  return m ? splitStepArgs(m[1]!).map(unquote).filter((x): x is string => !!x) : [];
};

/** Varredura incremental do texto do arquivo. */
export class IfcTextScanner {
  private rest = "";
  private inHeader = true;
  private headerText = "";
  private readonly counts = new Map<string, number>();
  private readonly siUnits = new Map<number, { type: string; prefix: string | null; name: string }>();
  private assignment: number[] = [];
  private app: IfcApplicationInfo = { name: null, version: null, identifier: null, person: null };
  private materialArity: number | null = null;
  private total = 0;

  push(chunk: string): void {
    const text = this.rest + chunk;
    let start = 0;
    // Instruções STEP terminam em ";" seguido de quebra de linha (ou no fim do pedaço).
    for (;;) {
      const end = text.indexOf(";", start);
      if (end < 0) break;
      // Um ";" dentro de texto entre aspas é raro; tratamos a instrução quando as aspas fecham.
      const stmt = text.slice(start, end);
      if ((stmt.match(/'/g)?.length ?? 0) % 2 === 1) {
        const close = text.indexOf("'", end);
        if (close < 0) break;
        const next = text.indexOf(";", close);
        if (next < 0) break;
        this.statement(text.slice(start, next));
        start = next + 1;
        continue;
      }
      this.statement(stmt);
      start = end + 1;
    }
    this.rest = text.slice(start);
  }

  private statement(raw: string): void {
    const s = raw.trim();
    if (!s) return;
    if (this.inHeader) {
      if (/^DATA$/i.test(s)) {
        this.inHeader = false;
        return;
      }
      this.headerText += s + ";\n";
      return;
    }
    const m = /^#(\d+)\s*=\s*([A-Z0-9_]+)\s*\(([\s\S]*)\)$/.exec(s);
    if (!m) return;
    const type = m[2]!.toUpperCase();
    this.total++;
    this.counts.set(type, (this.counts.get(type) ?? 0) + 1);
    if (type === "IFCSIUNIT") {
      const a = splitStepArgs(m[3]!);
      const enumOf = (v: string | undefined) => (v && /^\.(\w+)\.$/.exec(v)?.[1]) ?? null;
      this.siUnits.set(Number(m[1]), { type: enumOf(a[1]) ?? "", prefix: enumOf(a[2]), name: enumOf(a[3]) ?? "" });
    } else if (type === "IFCUNITASSIGNMENT") {
      this.assignment = [...m[3]!.matchAll(/#(\d+)/g)].map((x) => Number(x[1]));
    } else if (type === "IFCAPPLICATION") {
      const a = splitStepArgs(m[3]!);
      this.app = { ...this.app, version: unquote(a[1]), name: unquote(a[2]), identifier: unquote(a[3]) };
    } else if (type === "IFCPERSON" && !this.app.person) {
      const a = splitStepArgs(m[3]!);
      const parts = [unquote(a[2]), unquote(a[1])].filter(Boolean);
      if (parts.length) this.app.person = parts.join(" ");
    } else if (type === "IFCMATERIAL" && this.materialArity === null) {
      this.materialArity = splitStepArgs(m[3]!).length;
    }
  }

  finish(): IfcTextScan {
    if (this.rest.trim()) this.statement(this.rest);
    this.rest = "";
    const header = parseHeader(this.headerText);
    // Unidade de comprimento: a que está NA ATRIBUIÇÃO do projeto (o Eberick declara cm e m).
    let units: AssignedUnits = { lengthToSI: null, lengthLabel: null };
    const assigned = this.assignment.length ? this.assignment : [...this.siUnits.keys()];
    for (const id of assigned) {
      const u = this.siUnits.get(id);
      if (u?.type === "LENGTHUNIT" && u.name === "METRE") {
        units = { lengthToSI: SI_PREFIX[u.prefix ?? ""] ?? 1, lengthLabel: `${PREFIX_LABEL[u.prefix ?? ""] ?? ""}m` };
        break;
      }
    }
    const warnings: string[] = [];
    const declared = header.schema;
    if (declared && /^IFC2X3/i.test(declared)) {
      const found = IFC4_ONLY.filter((t) => this.counts.has(t));
      if (found.length) warnings.push(`Declarado IFC2X3, mas contém entidades de IFC4: ${found.join(", ")}.`);
      if (this.materialArity !== null && this.materialArity > 1)
        warnings.push(`Declarado IFC2X3, mas IfcMaterial tem ${this.materialArity} atributos (IFC4 tem 3; IFC2X3 tem 1): arquivo IFC4 adaptado.`);
    }
    return {
      header,
      application: this.app,
      units,
      entityCounts: this.counts,
      schema: { declared, warnings },
      totalEntities: this.total,
    };
  }
}

export function parseHeader(text: string): IfcHeader {
  const grab = (name: string) => {
    const m = new RegExp(`${name}\\s*\\(([\\s\\S]*?)\\)\\s*;`, "i").exec(text);
    return m ? splitStepArgs(m[1]!) : [];
  };
  const d = grab("FILE_DESCRIPTION");
  const n = grab("FILE_NAME");
  const s = grab("FILE_SCHEMA");
  return {
    description: listOf(d[0]),
    fileName: unquote(n[0]),
    timeStamp: unquote(n[1]),
    authors: listOf(n[2]),
    organizations: listOf(n[3]),
    preprocessor: unquote(n[4]),
    originatingSystem: unquote(n[5]),
    authorization: unquote(n[6]),
    schema: listOf(s[0])[0] ?? null,
  };
}

/** Varre um texto inteiro (útil em testes). */
export function scanIfcText(text: string): IfcTextScan {
  const sc = new IfcTextScanner();
  // pedaços pequenos de propósito: exercita a junção entre pedaços
  for (let i = 0; i < text.length; i += 4096) sc.push(text.slice(i, i + 4096));
  return sc.finish();
}

/** Varre um arquivo (Blob/File) em fluxo, decodificando como Latin-1 (o STEP é ASCII). */
export async function scanIfcBlob(blob: Blob): Promise<IfcTextScan> {
  const sc = new IfcTextScanner();
  const dec = new TextDecoder("latin1");
  const reader = blob.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    sc.push(dec.decode(value, { stream: true }));
  }
  sc.push(dec.decode());
  return sc.finish();
}
