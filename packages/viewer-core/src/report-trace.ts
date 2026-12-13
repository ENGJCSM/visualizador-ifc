/**
 * Relatórios de rastreabilidade e de armaduras (HTML autocontido, imprimível em PDF).
 */
import { svgBarChart } from "./reports";
import type { RebarRecord, RebarSummary, RebarGroup } from "./rebar";
import type { TraceRecord, TraceSummary } from "./traceability";
import type { EberickRow, EberickSummary, SteelCheckRow } from "./eberick";
import type { IfcTextScan } from "./ifc-text";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = (v: number | null | undefined, d = 2) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const cls = (c: string | null) => (c ?? "—").replace(/^IFC/, "");

/** Paleta categórica (ordem fixa) para diâmetros: tela escura e papel. */
export const SERIES_DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
export const SERIES_LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
export const OTHER_COLOR = "#8a8a8a";

const STYLE = `
  :root { --text:#191919; --muted:#666; --rule:#e2e2e2; --accent:#257de0; }
  * { box-sizing: border-box; }
  body { font: 13px/1.5 system-ui, "Segoe UI", Roboto, sans-serif; color: var(--text); margin: 0; background: #fff; }
  main { max-width: 960px; margin: 0 auto; padding: 32px 28px 48px; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 32px 0 8px; border-bottom: 2px solid var(--accent); padding-bottom: 4px; }
  h3 { font-size: 14px; margin: 18px 0 6px; }
  .meta { color: var(--muted); margin: 0 0 20px; }
  .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 16px 0; }
  .tile { border: 1px solid var(--rule); border-radius: 8px; padding: 10px 12px; }
  .tile b { display: block; font-size: 22px; font-weight: 600; } .tile span { color: var(--muted); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 4px; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 4px 8px; border-bottom: 1px solid var(--rule); vertical-align: top; }
  th { font-weight: 600; color: var(--muted); font-size: 12px; } .num { text-align: right; white-space: nowrap; }
  .note, .src { color: var(--muted); font-size: 12px; } .warn { color: #b35c00; }
  .sw { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
  figure { margin: 16px 0; } svg { max-width: 100%; height: auto; }
  ol.method li { margin-bottom: 4px; }
  @media print { main { padding: 0; } h2 { break-after: avoid; } figure, table { break-inside: avoid; } }`;

const page = (title: string, body: string) =>
  `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;

// ─── Rastreabilidade ─────────────────────────────────────────────────────────

export function buildTraceabilityHtml(input: { modelName: string; generatedAt: Date; records: TraceRecord[]; summary: TraceSummary }): string {
  const { records, summary } = input;
  const disciplines = summary.byDiscipline.map((d) => d.key);
  const withMat = records.filter((r) => r.materials.length > 0).length;
  const fromType = records.filter((r) => r.materialSource === "tipo").length;
  const criteria = new Map<string, number>();
  for (const r of records) criteria.set(`${r.discipline}|${r.criterion}`, (criteria.get(`${r.discipline}|${r.criterion}`) ?? 0) + 1);
  const byClassDisc = new Map<string, { discipline: string; criterion: string; count: number }>();
  for (const r of records) {
    const k = `${r.category}|${r.discipline}|${r.criterion}`;
    const cur = byClassDisc.get(k) ?? { discipline: r.discipline, criterion: r.criterion, count: 0 };
    cur.count++;
    byClassDisc.set(k, cur);
  }

  return page(
    `Rastreabilidade: ${input.modelName}`,
    `<h1>Relatório de rastreabilidade: ${esc(input.modelName)}</h1>
<p class="meta">Gerado em ${input.generatedAt.toLocaleString("pt-BR")} pelo Visualizador IFC</p>
<div class="tiles">
  <div class="tile"><b>${records.length.toLocaleString("pt-BR")}</b><span>elementos rastreados</span></div>
  <div class="tile"><b>${summary.byMaterial.filter((m) => !m.key.startsWith("(")).length}</b><span>materiais distintos</span></div>
  <div class="tile"><b>${n((withMat / Math.max(records.length, 1)) * 100, 1)}%</b><span>elementos com material associado</span></div>
  <div class="tile"><b>${summary.storeys.length}</b><span>pavimentos com elementos</span></div>
</div>

<h2>1. Como cada elemento é rastreado</h2>
<ol class="method">
  <li><b>Identidade</b>: GlobalId (identificador IFC único e permanente) e Tag (identificador do software de origem, ex.: Id do Revit).</li>
  <li><b>Pavimento</b>: o pavimento que contém o elemento na estrutura espacial do IFC (IfcRelContainedInSpatialStructure); partes de conjuntos herdam o pavimento do conjunto.</li>
  <li><b>Material</b>: os IfcMaterial associados ao elemento (IfcRelAssociatesMaterial), inclusive listas, camadas, perfis e constituintes. Quando o elemento não tem material próprio, vale o material do seu tipo (IfcRelDefinesByType), como prevê o IFC. Material do próprio elemento: <b>${withMat - fromType}</b>; herdado do tipo: <b>${fromType}</b>; sem material: <b>${records.length - withMat}</b>.</li>
  <li><b>Disciplina</b>: regras em ordem: (1) LoadBearing verdadeiro em Pset_*Common; (2) classe IFC estrutural; (3) categoria "Structural/Estrutural" no nome ou tipo; (4) classe de instalações; (5) classe arquitetônica; (6) Outros. O critério aplicado a cada elemento consta da planilha completa.</li>
</ol>

<h2>2. Disciplinas</h2>
<figure>${svgBarChart({ title: "Elementos por disciplina", data: summary.byDiscipline.map((d) => ({ label: d.key, value: d.count })), theme: "light" })}</figure>
<table><thead><tr><th>Classe IFC</th><th>Disciplina</th><th>Critério</th><th class="num">Elementos</th></tr></thead><tbody>
${[...byClassDisc.entries()]
  .sort((a, b) => b[1].count - a[1].count)
  .map(([k, v]) => `<tr><td>${esc(cls(k.split("|")[0]!))}</td><td>${esc(v.discipline)}</td><td class="src">${esc(v.criterion)}</td><td class="num">${v.count}</td></tr>`)
  .join("")}
</tbody></table>

<h2>3. Pavimento × disciplina</h2>
<table><thead><tr><th>Pavimento</th>${disciplines.map((d) => `<th class="num">${esc(d)}</th>`).join("")}<th class="num">Total</th></tr></thead><tbody>
${summary.storeys
  .map((s) => {
    const row = summary.matrix.get(s)!;
    const total = [...row.values()].reduce((a, b) => a + b, 0);
    return `<tr><td>${esc(s)}</td>${disciplines.map((d) => `<td class="num">${row.get(d) ?? 0}</td>`).join("")}<td class="num"><b>${total}</b></td></tr>`;
  })
  .join("")}
</tbody></table>

<h2>4. Materiais</h2>
<figure>${svgBarChart({ title: "Elementos por material (15 mais frequentes)", data: summary.byMaterial.slice(0, 15).map((m) => ({ label: m.key, value: m.count })), theme: "light" })}</figure>
<table><thead><tr><th>Material (IfcMaterial)</th><th class="num">Elementos</th></tr></thead><tbody>
${summary.byMaterial.map((m) => `<tr><td>${esc(m.key)}</td><td class="num">${m.count}</td></tr>`).join("")}
</tbody></table>
<p class="note">Um elemento com vários materiais (ex.: parede em camadas) conta uma vez em cada material.</p>

<h2>5. Planilha completa</h2>
<p>A rastreabilidade elemento a elemento (${records.length.toLocaleString("pt-BR")} linhas: GlobalId, Tag, classe, nome, tipo, materiais, pavimento, disciplina e critério) está no arquivo CSV "Rastreabilidade".</p>`,
  );
}

// ─── Armaduras ───────────────────────────────────────────────────────────────

const groupTable = (title: string, groups: RebarGroup[], opts: { colors?: Map<string, string>; showDiameter?: boolean; limit?: number } = {}) => {
  const rows = groups.slice(0, opts.limit ?? groups.length);
  return `<table><thead><tr><th>${esc(title)}</th>${opts.showDiameter ? '<th class="num">Ø (mm)</th>' : ""}<th class="num">Barras</th><th class="num">Comprimento (m)</th><th class="num">Massa (kg)</th><th class="num">% da massa</th></tr></thead><tbody>
${rows
  .map(
    (g, _i, all) =>
      `<tr><td>${opts.colors?.has(g.key) ? `<span class="sw" style="background:${opts.colors.get(g.key)}"></span>` : ""}${esc(g.key)}</td>${opts.showDiameter ? `<td class="num">${n(g.diameterMm, 1)}</td>` : ""}<td class="num">${g.count}</td><td class="num">${n(g.lengthM)}</td><td class="num">${n(g.massKg)}</td><td class="num">${n((g.massKg / Math.max(all.reduce((s, x) => s + x.massKg, 0), 1e-12)) * 100, 1)}</td></tr>`,
  )
  .join("")}
</tbody></table>${groups.length > rows.length ? `<p class="note">Mostrando ${rows.length} de ${groups.length}. A lista completa está no CSV.</p>` : ""}`;
};

export function buildRebarHtml(input: { modelName: string; generatedAt: Date; bars: RebarRecord[]; summary: RebarSummary }): string {
  const { bars, summary: s } = input;
  if (s.count === 0) {
    return page(`Armaduras: ${input.modelName}`, `<h1>Armaduras: ${esc(input.modelName)}</h1><p>Este arquivo não contém elementos IfcReinforcingBar.</p>`);
  }
  const colors = new Map(s.byDesignation.map((g, i) => [g.key, SERIES_LIGHT[i] ?? OTHER_COLOR]));
  const conf = { declarada: 0, contida: 0, centro: 0, nenhum: 0 };
  for (const b of bars) conf[b.hostConfidence ?? "nenhum"]++;
  const radiusSources = new Map<string, number>();
  const lengthSources = new Map<string, number>();
  for (const b of bars) {
    radiusSources.set(b.radiusSource ?? "não informado", (radiusSources.get(b.radiusSource ?? "não informado") ?? 0) + 1);
    lengthSources.set(b.lengthSource ?? "não informado", (lengthSources.get(b.lengthSource ?? "não informado") ?? 0) + 1);
  }
  const src = (m: Map<string, number>) => [...m.entries()].map(([k, v]) => `${esc(k)} (${v})`).join("; ");
  const kgPerM = s.totalLengthM > 0 ? s.totalMassKg / s.totalLengthM : null;
  const chart = (title: string, groups: RebarGroup[], limit = 15) =>
    svgBarChart({ title, data: groups.slice(0, limit).map((g) => ({ label: g.key, value: g.massKg })), theme: "light", unit: "kg", decimals: 1 });

  return page(
    `Armaduras: ${input.modelName}`,
    `<h1>Relatório de armaduras: ${esc(input.modelName)}</h1>
<p class="meta">Elementos IfcReinforcingBar · Gerado em ${input.generatedAt.toLocaleString("pt-BR")} pelo Visualizador IFC</p>
<div class="tiles">
  <div class="tile"><b>${s.count.toLocaleString("pt-BR")}</b><span>barras</span></div>
  <div class="tile"><b>${n(s.totalLengthM, 1)} m</b><span>comprimento total</span></div>
  <div class="tile"><b>${n(s.totalMassKg, 1)} kg</b><span>massa de aço calculada</span></div>
  <div class="tile"><b>${s.byDesignation.length}</b><span>designações de barra</span></div>
</div>

<h2>1. Método e fontes dos números</h2>
<ol class="method">
  <li><b>Diâmetro</b>: ${src(radiusSources)}. Diâmetro = 2 × raio, convertido da unidade do arquivo para milímetros.</li>
  <li><b>Comprimento</b>: ${src(lengthSources)}. Convertido para metros.</li>
  <li><b>Massa</b>: m = π · r² · L · ρ, com ρ = ${s.densityKgM3.toLocaleString("pt-BR")} kg/m³ (massa específica de referência do aço). ${kgPerM !== null ? `Média resultante: ${n(kgPerM, 3)} kg/m.` : ""}</li>
  <li><b>Pavimento e material</b>: lidos do IFC (estrutura espacial e IfcRelAssociatesMaterial).</li>
  <li><b>Elemento hospedeiro</b>: primeiro pelo <b>nome da barra</b> (padrão Eberick "V1 - Estribo": o prefixo é o nome do elemento; quando o nome se repete, como pilar e sapata "P1", vale o elemento que contém a barra): <b>${conf.declarada}</b>. Na falta do nome, <b>inferido pela geometria</b>: o menor elemento estrutural cuja caixa envolvente contém a barra, com 2 cm de tolerância. Barra inteira dentro da caixa: <b>${conf.contida}</b>; apenas o centro dentro: <b>${conf.centro}</b>; sem hospedeiro encontrado: <b>${conf.nenhum}</b>.</li>
</ol>
${s.withoutRadius || s.withoutLength ? `<p class="warn">Atenção: ${s.withoutRadius} barra(s) sem diâmetro e ${s.withoutLength} sem comprimento no IFC. Elas entram na contagem, mas não na massa.</p>` : ""}

<h2>2. Por designação (bitola)</h2>
${groupTable("Designação", s.byDesignation, { colors, showDiameter: true })}
<figure>${chart("Massa por designação", s.byDesignation)}</figure>

<h2>3. Por pavimento</h2>
${groupTable("Pavimento", s.byStorey)}
<figure>${chart("Massa por pavimento", s.byStorey)}</figure>

<h2>4. Por classe do elemento hospedeiro</h2>
${groupTable("Classe hospedeira", s.byHostCategory.map((g) => ({ ...g, key: g.key.replace(/^IFC/, "") })))}
<figure>${chart("Massa por classe hospedeira", s.byHostCategory.map((g) => ({ ...g, key: g.key.replace(/^IFC/, "") })))}</figure>

<h2>5. Por elemento hospedeiro</h2>
${groupTable("Elemento hospedeiro (nome · Tag)", s.byHost, { limit: 40 })}
<figure>${chart("Massa por elemento hospedeiro (15 maiores)", s.byHost.filter((g) => !g.key.startsWith("(")))}</figure>

<h2>6. Por material</h2>
${groupTable("Material", s.byMaterial)}
${s.byRole.length > 1 ? `<h2>6a. Por função da barra</h2>\n${groupTable("Função", s.byRole, { limit: 40 })}` : ""}

<h2>7. Quadro de barras</h2>
<p>A relação barra a barra (${s.count.toLocaleString("pt-BR")} linhas: GlobalId, Tag, designação, diâmetro, comprimento, massa, pavimento, material, hospedeiro e confiança) está no arquivo CSV "Armaduras".</p>`,
  );
}

// ─── Relatório Eberick ──────────────────────────────────────────────────────

export interface EberickReportInput {
  modelName: string;
  generatedAt: Date;
  scan: IfcTextScan | null;
  summary: EberickSummary;
  rows: EberickRow[];
  steelCheck: SteelCheckRow[];
  rebarCount: number;
}

export function buildEberickHtml(input: EberickReportInput): string {
  const { summary: s, scan } = input;
  const h = scan?.header;
  const app = scan?.application;
  const st = s.status;
  const items = (kind: string[]) => s.items.filter((i) => kind.includes(i.kind));
  const itemTable = (title: string, list: typeof s.items) =>
    list.length
      ? `<h3>${esc(title)}</h3><table><thead><tr><th>Insumo</th><th class="num">Elementos</th><th class="num">Quantidade</th><th>Un.</th></tr></thead><tbody>${list
          .map((i) => `<tr><td>${esc(i.spec)}</td><td class="num">${i.elements}</td><td class="num">${n(i.value, i.unit === "kg" ? 1 : 3)}</td><td>${esc(i.unit)}</td></tr>`)
          .join("")}</tbody></table>`
      : "";
  const notDesigned = input.rows.filter((r) => r.info.status === "nao-dimensionado" || r.info.status === "erro");
  return page(
    `Eberick: ${input.modelName}`,
    `<h1>Relatório Eberick: ${esc(input.modelName)}</h1>
<p class="meta">Gerado em ${input.generatedAt.toLocaleString("pt-BR")} pelo Visualizador IFC, a partir dos conjuntos de propriedades AltoQi_Eberick do arquivo.</p>
<div class="tiles">
  <div class="tile"><b>${s.eberickElements.toLocaleString("pt-BR")}</b><span>elementos com dados do Eberick</span></div>
  <div class="tile"><b>${n(s.concreteM3, 2)} m³</b><span>concreto</span></div>
  <div class="tile"><b>${n(s.formworkM2, 1)} m²</b><span>fôrma</span></div>
  <div class="tile"><b>${n(s.steelKg, 1)} kg</b><span>aço declarado</span></div>
</div>
<h2>1. Origem do arquivo</h2>
<table><tbody>
<tr><th>Programa</th><td>${esc([app?.name, app?.version].filter(Boolean).join(" ") || h?.originatingSystem || "—")}</td></tr>
<tr><th>Exportado por</th><td>${esc(app?.person || h?.authors.join(", ") || "—")}</td></tr>
<tr><th>Data da exportação</th><td>${esc(h?.timeStamp ?? "—")}</td></tr>
<tr><th>Gerador IFC</th><td>${esc(h?.preprocessor || "—")}</td></tr>
<tr><th>Esquema / visão</th><td>${esc([h?.schema, ...(h?.description ?? [])].filter(Boolean).join(" · ") || "—")}</td></tr>
<tr><th>Unidade de comprimento</th><td>${esc(scan?.units.lengthLabel ?? "—")}</td></tr>
</tbody></table>
${(scan?.schema.warnings ?? []).map((w) => `<p class="warn">${esc(w)}</p>`).join("")}
<h2>2. Situação do dimensionamento</h2>
<p>Dimensionados: <b>${st.dimensionado.length}</b> · Não dimensionados: <b>${st["nao-dimensionado"].length}</b> · Com erro: <b>${st.erro.length}</b> · Sem status: <b>${st["sem-status"].length}</b>.</p>
${notDesigned.length ? `<table><thead><tr><th>Elemento</th><th>Tipo</th><th>Pavimento</th><th>Status</th></tr></thead><tbody>${notDesigned.map((r) => `<tr><td>${esc(r.name ?? "—")}</td><td>${esc(r.info.elementType ?? cls(r.category))}</td><td>${esc(r.storey ?? "—")}</td><td class="warn">${r.info.status === "erro" ? "Erro" : "Não dimensionado"}</td></tr>`).join("")}</tbody></table>` : '<p class="note">Todos os elementos com status estão dimensionados.</p>'}
<h2>3. Quantitativos (declarados pelo Eberick)</h2>
${itemTable("Concreto", items(["concreto"]))}
${itemTable("Fôrma", items(["forma"]))}
${itemTable("Aço", items(["armadura", "tela", "protensao"]))}
${itemTable("Outros", items(["outro"]))}
<figure>${svgBarChart({ title: "Aço declarado por bitola (kg)", data: [...s.steelByDiameter.entries()].sort((a, b) => a[0] - b[0]).map(([d, kg]) => ({ label: `ø ${n(d, 1)}`, value: kg })), theme: "light", unit: "kg", decimals: 1 })}</figure>
<h2>4. Por pavimento</h2>
<table><thead><tr><th>Pavimento</th><th class="num">Elementos</th><th class="num">Concreto (m³)</th><th class="num">Fôrma (m²)</th><th class="num">Aço (kg)</th><th class="num">Taxa (kg/m³)</th></tr></thead><tbody>
${s.byStorey.map((r) => `<tr><td>${esc(r.storey)}</td><td class="num">${r.elements}</td><td class="num">${n(r.concreteM3, 3)}</td><td class="num">${n(r.formworkM2, 2)}</td><td class="num">${n(r.steelKg, 1)}</td><td class="num">${r.concreteM3 > 0 ? n(r.steelKg / r.concreteM3, 1) : "—"}</td></tr>`).join("")}
</tbody></table>
<h2>5. Por tipo de elemento</h2>
<table><thead><tr><th>Tipo</th><th class="num">Elementos</th><th class="num">Concreto (m³)</th><th class="num">Fôrma (m²)</th><th class="num">Aço (kg)</th><th class="num">Taxa (kg/m³)</th></tr></thead><tbody>
${s.byType.map((r) => `<tr><td>${esc(r.type)}</td><td class="num">${r.elements}</td><td class="num">${n(r.concreteM3, 3)}</td><td class="num">${n(r.formworkM2, 2)}</td><td class="num">${n(r.steelKg, 1)}</td><td class="num">${r.concreteM3 > 0 ? n(r.steelKg / r.concreteM3, 1) : "—"}</td></tr>`).join("")}
</tbody></table>
<h2>6. Conferência do aço: declarado × barras 3D</h2>
${input.steelCheck.length
  ? `<p>Compara, por bitola, o aço dos quantitativos do Eberick com o aço medido nas ${input.rebarCount.toLocaleString("pt-BR")} barras 3D do arquivo (π·r²·L·7.850 kg/m³, L medido na diretriz da barra), acrescido de 10% de perdas como faz o Eberick nos quantitativos. Tolerância: 3%.</p>
<table><thead><tr><th>Bitola</th><th class="num">Declarado (kg)</th><th class="num">Barras 3D (kg)</th><th class="num">3D + 10% (kg)</th><th class="num">Diferença (kg)</th><th class="num">Diferença</th><th>Resultado</th></tr></thead><tbody>
${input.steelCheck.map((r) => `<tr><td>ø ${n(r.diameterMm, 1)} mm</td><td class="num">${n(r.declaredKg, 1)}</td><td class="num">${n(r.measuredKg, 1)}</td><td class="num">${n(r.measuredWithLossKg, 1)}</td><td class="num">${n(r.diffKg, 1)}</td><td class="num">${r.diffPct === null ? "—" : `${n(r.diffPct, 1)}%`}</td><td class="${r.ok === false ? "warn" : ""}">${r.ok === null ? "só em um lado" : r.ok ? "confere" : "diverge"}</td></tr>`).join("")}
</tbody></table>
<p class="note">Diferenças pequenas são esperadas: o Eberick soma comprimentos de pranchas (com arredondamentos e emendas) e o modelo 3D traz as barras posicionadas. Divergências grandes indicam barras ausentes no 3D (o Eberick ainda não exporta, por exemplo, armaduras de pré-moldados, vigas curvas e reservatórios) ou quantitativos desatualizados.</p>`
  : '<p class="note">Sem dados para conferir: o arquivo precisa ter quantitativos (opção "Quantitativos") e armaduras 3D (opção "Exportar armaduras 3D").</p>'}`,
  );
}