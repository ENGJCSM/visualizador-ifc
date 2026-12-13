/**
 * Relatório completo em HTML autocontido (abre em qualquer navegador, imprime em PDF).
 * Usado tanto na tela (dentro do app) quanto como arquivo para enviar ao cliente.
 */
import { svgBarChart, type ClassSummary, type ProjectUnits, type StoreyRow } from "./reports";

export interface ReportInput {
  modelName: string;
  generatedAt: Date;
  units: ProjectUnits;
  storeys: StoreyRow[];
  classes: ClassSummary[];
  totalElements: number;
  schema?: string | null;
  projectName?: string | null;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const n = (v: number | null | undefined, d = 2) =>
  v === null || v === undefined ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
const cls = (c: string) => c.replace(/^IFC/, "");

export function buildReportHtml(r: ReportInput): string {
  const topClasses = r.classes.slice(0, 12);
  const withVolume = r.classes.filter((c) => c.volume && c.volume.total > 0).sort((a, b) => b.volume!.total - a.volume!.total).slice(0, 12);
  const storeysChart = svgBarChart({
    title: "Elementos por pavimento",
    data: r.storeys.map((s) => ({ label: s.name, value: s.elements })),
    theme: "light",
  });
  const classChart = svgBarChart({
    title: "Elementos por classe IFC (12 maiores)",
    data: topClasses.map((c) => ({ label: cls(c.category), value: c.count })),
    theme: "light",
  });
  const volumeChart = withVolume.length
    ? svgBarChart({
        title: "Volume por classe IFC (m³)",
        data: withVolume.map((c) => ({ label: cls(c.category), value: c.volume!.total })),
        theme: "light",
        unit: "m³",
        decimals: 2,
      })
    : "";
  const totalVolume = r.classes.reduce((s, c) => s + (c.volume?.total ?? 0), 0);
  const knownStoreys = r.storeys.filter((s) => s.elevationM !== null);
  const span = knownStoreys.length > 1 ? knownStoreys.at(-1)!.elevationM! - knownStoreys[0]!.elevationM! : null;

  const measureCell = (m: ClassSummary["volume"], count: number) =>
    m
      ? `<td class="num">${n(m.total)}</td><td class="src">${esc(m.source)}${m.withValue < count ? ` <em>(${m.withValue} de ${count})</em>` : ""}</td>`
      : `<td class="num">—</td><td class="src">não informado no IFC</td>`;

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório BIM: ${esc(r.modelName)}</title>
<style>
  :root { --text:#191919; --muted:#666; --rule:#e2e2e2; --accent:#257de0; }
  * { box-sizing: border-box; }
  body { font: 13px/1.5 system-ui, "Segoe UI", Roboto, sans-serif; color: var(--text); margin: 0; background: #fff; }
  main { max-width: 900px; margin: 0 auto; padding: 32px 28px 48px; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 32px 0 8px; border-bottom: 2px solid var(--accent); padding-bottom: 4px; }
  .meta { color: var(--muted); margin: 0 0 20px; }
  .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 16px 0; }
  .tile { border: 1px solid var(--rule); border-radius: 8px; padding: 10px 12px; }
  .tile b { display: block; font-size: 22px; font-weight: 600; } .tile span { color: var(--muted); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 4px; font-variant-numeric: tabular-nums; }
  th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid var(--rule); vertical-align: top; }
  th { font-weight: 600; color: var(--muted); font-size: 12px; } td.num, th.num { text-align: right; white-space: nowrap; }
  td.src { color: var(--muted); font-size: 11px; } td.src em { color: #b35c00; font-style: normal; }
  .note { color: var(--muted); font-size: 12px; } figure { margin: 16px 0; } svg { max-width: 100%; height: auto; }
  @media print { main { padding: 0; } h2 { break-after: avoid; } figure, table { break-inside: avoid; } }
</style></head><body><main>
<h1>Relatório BIM: ${esc(r.modelName)}</h1>
<p class="meta">${r.projectName ? `Projeto: ${esc(r.projectName)} · ` : ""}${r.schema ? `Esquema ${esc(r.schema)} · ` : ""}Gerado em ${r.generatedAt.toLocaleString("pt-BR")} pelo Visualizador IFC</p>

<div class="tiles">
  <div class="tile"><b>${r.totalElements.toLocaleString("pt-BR")}</b><span>elementos construtivos</span></div>
  <div class="tile"><b>${r.classes.length}</b><span>classes IFC</span></div>
  <div class="tile"><b>${r.storeys.length}</b><span>pavimentos</span></div>
  <div class="tile"><b>${totalVolume > 0 ? n(totalVolume, 1) + " m³" : "—"}</b><span>volume informado no IFC</span></div>
</div>

<h2>1. Pavimentos</h2>
<p>Designação e cota de cada pavimento (atributo <code>Elevation</code> do IfcBuildingStorey). A altura é a
diferença entre a cota do pavimento e a do pavimento imediatamente acima (piso a piso).${span !== null ? ` Do pavimento mais baixo ao mais alto: <b>${n(span)} m</b>.` : ""}</p>
<table><thead><tr><th>Pavimento</th><th class="num">Cota (m)</th><th class="num">Altura piso a piso (m)</th><th class="num">Elementos</th></tr></thead><tbody>
${r.storeys.map((s) => `<tr><td>${esc(s.name)}</td><td class="num">${n(s.elevationM)}</td><td class="num">${n(s.heightM)}</td><td class="num">${s.elements}</td></tr>`).join("\n")}
</tbody></table>
<p class="note">"—" na altura do último pavimento: não há pavimento acima para medir a diferença. A coluna Elementos conta tudo o que está contido no pavimento, inclusive as partes de conjuntos (ex.: barras de uma treliça).</p>
<figure>${storeysChart}</figure>

<h2>2. Elementos por classe</h2>
<figure>${classChart}</figure>

<h2>3. Quantitativos por classe</h2>
<p>Somas das propriedades de volume, área e comprimento presentes no próprio IFC, convertidas para m³, m² e m.
Para cada classe usamos uma única propriedade por grandeza (a presente no maior número de elementos), indicada
abaixo do valor, para nunca somar o mesmo volume duas vezes. Quando nem todos os elementos têm a propriedade, a
cobertura aparece em laranja.</p>
<table><thead><tr><th>Classe</th><th class="num">Qtd.</th><th class="num">Volume (m³)</th><th>origem</th><th class="num">Área (m²)</th><th>origem</th><th class="num">Comprimento (m)</th><th>origem</th></tr></thead><tbody>
${r.classes
  .map((c) => `<tr><td>${esc(cls(c.category))}</td><td class="num">${c.count}</td>${measureCell(c.volume, c.count)}${measureCell(c.area, c.count)}${measureCell(c.length, c.count)}</tr>`)
  .join("\n")}
</tbody></table>
${volumeChart ? `<figure>${volumeChart}</figure>` : ""}

<h2>4. Unidades declaradas no arquivo</h2>
<table><tbody>
<tr><td>Comprimento</td><td>${esc(r.units.length.label)}</td><td class="note">1 ${esc(r.units.length.label)} = ${r.units.length.toSI} m</td></tr>
<tr><td>Área</td><td>${esc(r.units.area.label)}</td><td class="note">1 ${esc(r.units.area.label)} = ${r.units.area.toSI} m²</td></tr>
<tr><td>Volume</td><td>${esc(r.units.volume.label)}</td><td class="note">1 ${esc(r.units.volume.label)} = ${r.units.volume.toSI} m³</td></tr>
</tbody></table>
<p class="note">Os quantitativos refletem o que o autor do modelo exportou; elementos sem a propriedade não entram na soma.</p>
</main></body></html>`;
}
