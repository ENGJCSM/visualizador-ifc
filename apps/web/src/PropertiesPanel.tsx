import type { ElementProperties } from "@vifc/viewer-core";

const fmt = (v: unknown): string => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
  return String(v);
};

export function PropertiesPanel({ props }: { props: ElementProperties | null }) {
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
