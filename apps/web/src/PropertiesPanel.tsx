import { Fragment } from "react";
import { fmtValue as fmt } from "./format";
import { SECTION_LABEL, eberickInfo, orderGroups, type ElementProperties } from "@vifc/viewer-core";

interface Props {
  props: ElementProperties | null;
  onExport?: () => void;
  onIsolate?: () => void;
}

const STATUS_LABEL = { dimensionado: "Dimensionado", "nao-dimensionado": "Não dimensionado", erro: "Erro de dimensionamento" } as const;

export function PropertiesPanel({ props, onExport, onIsolate }: Props) {
  if (!props) return <p className="muted">Clique em um elemento do modelo.</p>;
  const eb = eberickInfo(props);
  const groups = orderGroups(props.groups);
  return (
    <div className="props">
      <p className="element-title">
        <strong>{props.name ?? "(sem nome)"}</strong>
        <br />
        <small>
          {props.category} · {props.guid}
        </small>
      </p>
      {eb.isEberick && (
        <div className="eb-card">
          <div className="eb-head">
            <span className="eb-tag">Eberick</span>
            {eb.status && <span className={`eb-status ${eb.status}`}>{STATUS_LABEL[eb.status]}</span>}
          </div>
          <dl>
            {eb.elementType && (<><dt>Elemento</dt><dd>{eb.elementType}</dd></>)}
            {eb.section && (<><dt>Seção</dt><dd>{eb.section} cm</dd></>)}
            {eb.concreteClass && (<><dt>Concreto</dt><dd>{eb.concreteClass}</dd></>)}
            {eb.coverCm !== null && (<><dt>Cobrimento</dt><dd>{fmt(eb.coverCm)} cm</dd></>)}
            {eb.reinforcementRatio && (<><dt>Taxa de armadura</dt><dd>{eb.reinforcementRatio}</dd></>)}
            {eb.items.filter((i) => i.kind === "concreto").map((i) => (<Fragment key={i.name}><dt>Volume</dt><dd>{fmt(i.value)} m³</dd></Fragment>))}
            {eb.items.some((i) => i.unit === "kg") && (
              <>
                <dt>Aço</dt>
                <dd>{fmt(Math.round(eb.items.filter((i) => i.unit === "kg").reduce((s, i) => s + i.value, 0) * 100) / 100)} kg</dd>
              </>
            )}
          </dl>
        </div>
      )}
      <div className="actions">
        {onIsolate && (
          <button className="link" onClick={onIsolate} title="Mostra só este elemento">
            Isolar
          </button>
        )}
        {onExport && (
          <button className="link" onClick={onExport}>
            Exportar para Excel (CSV)
          </button>
        )}
      </div>
      {groups.map((g, i) => (
        <details key={`${g.name}-${i}`} open={g.kind !== "attributes" && g.section !== "norma"}>
          <summary>
            {g.name} <small className="muted">({g.properties.length})</small>
            {g.section !== "atributos" && g.section !== "outro" && <span className={`sec-tag ${g.section}`}>{SECTION_LABEL[g.section]}</span>}
          </summary>
          <table>
            <tbody>
              {g.properties.map((p) => (
                <tr key={p.name}>
                  <th>{p.name}</th>
                  <td>{fmt(p.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ))}
    </div>
  );
}
