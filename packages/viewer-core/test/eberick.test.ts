import { describe, expect, it } from "vitest";
import { decodeIfcString, scanIfcText } from "../src/ifc-text";
import {
  crossCheckSteel,
  eberickInfo,
  normalizeDiameter,
  orderGroups,
  parseItemName,
  psetSection,
  splitBarName,
  summarizeEberick,
  type EberickRow,
} from "../src/eberick";
import { arcLength3, bendingSchedule, massKg, polylineLength, summarizeRebars, type RebarRecord } from "../src/rebar";
import type { ElementProperties } from "../src/properties";

// Trechos no formato exato dos arquivos exportados pelo Eberick (2025-06 e 2026-09).
const EBERICK_2025 = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('IFC4'),'2;1');
FILE_NAME('','2025-09-18T14:33:33',(''),('',''),'','IfcPlusPlus','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.CENTI.,.METRE.);
#2=IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.);
#3=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);
#15=IFCUNITASSIGNMENT((#1,#3));
#22=IFCPERSON($,$,'FULANO DE TAL',(),(),(),(),());
#25=IFCAPPLICATION(#23,'2025-06 [v. 17.307]','Eberick','Eberick');
#40=IFCMATERIAL('Concreto',$,$);
#286719=IFCPROPERTYSINGLEVALUE('Concreto - C-30 - Abatimento 10 cm',$,IFCVOLUMEMEASURE(0.330961),$);
ENDSEC;
END-ISO-10303-21;
`;

const EBERICK_2026_HEADER = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]'),'2;1');
FILE_NAME('Projeto_Ves\\S\\co Final[]','2026-12-13T13:27:04',('autor@exemplo.com'),('org'),'IfcPlusPlus AltoQi r115','AltoQi Eberick - 2026-09','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.CENTI.,.METRE.);
#15=IFCUNITASSIGNMENT((#1));
ENDSEC;
`;

describe("decodeIfcString", () => {
  it("decodifica os escapes STEP usados pelo Eberick", () => {
    expect(decodeIfcString("AltoQi_Eberick_Padr\\S\\co")).toBe("AltoQi_Eberick_Padrão");
    expect(decodeIfcString("Se\\S\\g\\S\\co_bw")).toBe("Seção_bw");
    expect(decodeIfcString("Armadura - A\\S\\go CA50 - \\S\\x 8.0 mm")).toBe("Armadura - Aço CA50 - ø 8.0 mm");
    expect(decodeIfcString("\\X2\\00E700E3\\X0\\o")).toBe("ção");
    expect(decodeIfcString("D''Avila")).toBe("D'Avila");
  });
});

describe("scanIfcText", () => {
  it("usa a unidade de comprimento ATRIBUÍDA ao projeto (cm), não a primeira declarada", () => {
    const s = scanIfcText(EBERICK_2025);
    expect(s.units.lengthToSI).toBe(0.01);
    expect(s.units.lengthLabel).toBe("cm");
    expect(s.application).toEqual({ name: "Eberick", version: "2025-06 [v. 17.307]", identifier: "Eberick", person: "FULANO DE TAL" });
    expect(s.header.schema).toBe("IFC4");
    expect(s.schema.warnings).toEqual([]);
    expect(s.entityCounts.get("IFCSIUNIT")).toBe(3);
  });

  it("lê o cabeçalho completo do Eberick 2026", () => {
    const s = scanIfcText(EBERICK_2026_HEADER);
    expect(s.header.fileName).toBe("Projeto_Vesão Final[]");
    expect(s.header.originatingSystem).toBe("AltoQi Eberick - 2026-09");
    expect(s.header.preprocessor).toBe("IfcPlusPlus AltoQi r115");
    expect(s.header.authors).toEqual(["autor@exemplo.com"]);
    expect(s.header.description).toEqual(["ViewDefinition [ReferenceView_V1.2]"]);
  });

  it("avisa quando um arquivo declarado IFC2X3 tem conteúdo de IFC4 (opção 'IFC 2x3' do Eberick)", () => {
    const s = scanIfcText(EBERICK_2025.replace(/IFC4/g, "IFC2X3"));
    expect(s.schema.declared).toBe("IFC2X3");
    expect(s.schema.warnings.join(" ")).toMatch(/IfcMaterial tem 3 atributos/);
  });
});

describe("Psets do Eberick", () => {
  it("classifica os conjuntos, inclusive a grafia 'Ebercik' da ajuda", () => {
    expect(psetSection("AltoQi_Eberick_Elemento")).toBe("dimensionamento");
    expect(psetSection("AltoQi_Eberick_Padrão")).toBe("padrao");
    expect(psetSection("AltoQi_Ebercik_Padrão")).toBe("padrao");
    expect(psetSection("AltoQi_Eberick_Cargas")).toBe("cargas");
    expect(psetSection("AltoQi_Eberick-Itens_associados")).toBe("quantitativos");
    expect(psetSection("AltoQi_Eberick-Item_3")).toBe("quantitativos");
    expect(psetSection("Pset_BeamCommon")).toBe("norma");
    expect(psetSection("Pset_ConcreteElementGeneral")).toBe("norma");
    expect(psetSection("Meu grupo")).toBe("outro");
  });

  it("interpreta a descrição dos insumos", () => {
    expect(parseItemName("Armadura - Aço CA50 - ø 8.0 mm")).toMatchObject({ kind: "armadura", steelGrade: "CA50", diameterMm: 8 });
    expect(parseItemName("Armadura - Aço CA60 - ø 5.0 mm")).toMatchObject({ kind: "armadura", steelGrade: "CA60", diameterMm: 5 });
    expect(parseItemName("Concreto - C-30 - Abatimento 10 cm")).toMatchObject({ kind: "concreto", spec: "C-30 - Abatimento 10 cm", diameterMm: null });
    expect(parseItemName("Forma - Estrutura - Concreto")).toMatchObject({ kind: "forma" });
  });

  const viga = (status: string, steel10: number): ElementProperties => ({
    category: "IFCBEAM",
    guid: "g",
    name: "V1",
    groups: [
      { name: "Atributos", kind: "attributes", properties: [] },
      { name: "Pset_BeamCommon", kind: "pset", properties: [{ name: "Reference", value: "Viga C-30" }] },
      {
        name: "AltoQi_Eberick_Elemento",
        kind: "pset",
        properties: [
          { name: "Elemento", value: "Viga" },
          { name: "Seção_bw", value: 14, type: "IFCLENGTHMEASURE" },
          { name: "Seção_h", value: 35, type: "IFCLENGTHMEASURE" },
          { name: "Taxa de armadura", value: "0.32 %" },
        ],
      },
      { name: "AltoQi_Eberick_Padrão", kind: "pset", properties: [{ name: "Classe de concreto", value: "C-30" }, { name: "Cobrimento", value: 2 }] },
      { name: "AltoQi_Eberick_Cargas", kind: "pset", properties: [{ name: "Cargas de parede (G2)", value: 390 }] },
      {
        name: "AltoQi_Eberick-Itens_associados",
        kind: "pset",
        properties: [
          { name: "Status", value: status },
          { name: "Concreto - C-30 - Abatimento 10 cm", value: 0.330961, type: "IFCVOLUMEMEASURE" },
          { name: "Forma - Estrutura - Concreto", value: 5.673623, type: "IFCAREAMEASURE" },
          { name: "Armadura - Aço CA50 - ø 8.0 mm", value: 13.1718, type: "IFCMASSMEASURE" },
          { name: "Armadura - Aço CA50 - ø 10.0 mm", value: steel10, type: "IFCMASSMEASURE" },
        ],
      },
    ],
  });

  it("lê dimensionamento, seção, cargas e quantitativos de um elemento", () => {
    const i = eberickInfo(viga("Dimensionado", 5.76296));
    expect(i.isEberick).toBe(true);
    expect(i.status).toBe("dimensionado");
    expect(i.elementType).toBe("Viga");
    expect(i.section).toBe("14 × 35");
    expect(i.concreteClass).toBe("C-30");
    expect(i.coverCm).toBe(2);
    expect(i.loads).toEqual([{ name: "Cargas de parede (G2)", value: 390 }]);
    expect(i.items.map((x) => [x.kind, x.unit, x.diameterMm])).toEqual([
      ["concreto", "m³", null],
      ["forma", "m²", null],
      ["armadura", "kg", 8],
      ["armadura", "kg", 10],
    ]);
    expect(eberickInfo(viga("Não dimensionado", 0)).status).toBe("nao-dimensionado");
  });

  it("ordena os grupos: atributos e Eberick primeiro", () => {
    expect(orderGroups(viga("Dimensionado", 1).groups).map((g) => g.section)).toEqual(["dimensionamento", "quantitativos", "padrao", "cargas", "norma", "atributos"]);
  });

  it("soma os quantitativos do projeto por insumo, pavimento e tipo", () => {
    const rows: EberickRow[] = [
      { localId: 1, category: "IFCBEAM", name: "V1", storey: "N1", info: eberickInfo(viga("Dimensionado", 5)) },
      { localId: 2, category: "IFCBEAM", name: "V2", storey: "N2", info: eberickInfo(viga("Não dimensionado", 7)) },
    ];
    const s = summarizeEberick(rows);
    expect(s.eberickElements).toBe(2);
    expect(s.status.dimensionado).toEqual([1]);
    expect(s.status["nao-dimensionado"]).toEqual([2]);
    expect(s.concreteM3).toBeCloseTo(0.661922, 9);
    expect(s.formworkM2).toBeCloseTo(11.347246, 9);
    expect(s.steelKg).toBeCloseTo(13.1718 * 2 + 12, 9);
    expect(s.steelByDiameter.get(10)).toBeCloseTo(12, 9);
    expect(s.byStorey.map((x) => x.storey)).toEqual(["N1", "N2"]);
    expect(s.items[0]!.kind).toBe("concreto");
  });

  it("confere aço declarado × medido com tolerância", () => {
    const r = crossCheckSteel(new Map([[8, 100], [10, 50]]), new Map([[8, 101], [10, 60], [12.5, 3]]), 3, 1);
    expect(r.map((x) => [x.diameterMm, x.ok])).toEqual([[8, true], [10, false], [12.5, null]]);
    expect(r[1]!.diffPct).toBeCloseTo(20, 9);
    // Padrão: declarado do Eberick = barras 3D + 10% de perdas (ø 20 do arquivo de teste: 47,3 × 43,0).
    const d = crossCheckSteel(new Map([[20, 47.3]]), new Map([[20, 43.0]]));
    expect(d[0]!.ok).toBe(true);
    expect(d[0]!.measuredWithLossKg).toBeCloseTo(47.3, 6);
    expect(normalizeDiameter(9.9999)).toBe(10);
    expect(normalizeDiameter(6.29)).toBe(6.3);
  });

  it("separa hospedeiro e função do nome das barras do Eberick", () => {
    expect(splitBarName("CN0-1 - Estribo")).toEqual({ host: "CN0-1", role: "Estribo" });
    expect(splitBarName("LN1-5 - Inferior X")).toEqual({ host: "LN1-5", role: "Inferior X" });
    expect(splitBarName("Rebar 16M")).toEqual({ host: null, role: null });
  });
});

describe("geometria das armaduras", () => {
  it("mede a diretriz do estribo do Eberick (composta de polilinhas, em cm)", () => {
    // Barra "LN1-5 - Inferior X" do arquivo real: 5 trechos retos.
    const pts: Array<[number, number, number]> = [
      [-13.334032029463145, 0, -0.25],
      [-45.25, 0, -0.25],
      [-45.25, 0, -5.75],
      [45.25, 0, -5.75],
      [45.25, 0, -0.25],
      [13.334032029463145, 0, -0.25],
    ];
    expect(polylineLength(pts)).toBeCloseTo(31.915967970536855 * 2 + 5.5 * 2 + 90.5, 9);
  });

  it("mede arcos por três pontos (dobras com IfcArcIndex)", () => {
    // quarto de circunferência de raio 2
    expect(arcLength3([2, 0, 0], [Math.SQRT2, Math.SQRT2, 0], [0, 2, 0])).toBeCloseTo(Math.PI, 9);
    // semicircunferência
    expect(arcLength3([2, 0, 0], [0, 2, 0], [-2, 0, 0])).toBeCloseTo(2 * Math.PI, 9);
    // colinear = reta
    expect(arcLength3([0, 0, 0], [1, 0, 0], [3, 0, 0])).toBeCloseTo(3, 9);
  });

  it("usa o volume da geometria quando existe (telas, cabos)", () => {
    expect(massKg({ radiusM: null, lengthM: null, volumeM3: 0.001 }, 7850)).toBeCloseTo(7.85, 9);
    expect(massKg({ radiusM: 0.005, lengthM: 2 }, 7850)).toBeCloseTo(Math.PI * 0.005 ** 2 * 2 * 7850, 9);
  });

  it("monta a tabela de aço por elemento, agrupando barras iguais em posições", () => {
    const bar = (id: number, host: string, r: number, L: number, role: string): RebarRecord => ({
      localId: id, guid: String(id), designation: "x", radiusM: r, lengthM: L, storey: "N1", hostLabel: host, hostCategory: "IFCBEAM", material: null, role,
    });
    const rows = bendingSchedule([
      bar(1, "V1", 0.005, 2.001, "Inferior"),
      bar(2, "V1", 0.005, 2.004, "Inferior"),
      bar(3, "V1", 0.0025, 0.9, "Estribo"),
      bar(4, "V2", 0.005, 3, "Superior"),
    ]);
    expect(rows.map((r) => [r.host, r.position, r.diameterMm, r.quantity, r.unitLengthM])).toEqual([
      ["V1", "N1", 10, 2, 2],
      ["V1", "N2", 5, 1, 0.9],
      ["V2", "N1", 10, 1, 3],
    ]);
    const s = summarizeRebars([bar(1, "V1", 0.005, 2, "Inferior"), bar(3, "V1", 0.0025, 1, "Estribo")]);
    expect([...s.massByDiameter.keys()]).toEqual([10, 5]);
  });
});
