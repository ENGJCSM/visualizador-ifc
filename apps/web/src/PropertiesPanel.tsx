import { fmtValue as fmt } from "./format";
import type { ElementProperties } from "@vifc/viewer-core";

interface Props {
  props: ElementProperties | null;
  onExport?: () => void;
  onIsolate?: () => void;
}

export function PropertiesPanel({ props, onExport, onIsolate }: Props) {
  if (!props) return <p className="muted">Dê um duplo clique em um elemento do modelo.</p>;
  return (
    <div className="props">
      <p className="element-title">
        <strong>{props.name ?? "(sem nome)"}</strong>
        <br />
        <small>
          {props.category} · {props.guid}
        </small>
      </p>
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
      {props.groups.map((g) => (
        <details key={g.name} open={g.kind !== "attributes"}>
          <summary>
            {g.name} <small className="muted">({g.properties.length})</small>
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
