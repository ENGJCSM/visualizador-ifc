import type { CategoryGroup } from "@vifc/viewer-core";
import type { ModelState } from "./App";
import { classLabel } from "./format";

interface Props {
  model: ModelState;
  onToggle: (g: CategoryGroup) => void;
  onExport: (g: CategoryGroup) => void;
}

export function ClassesPanel({ model, onToggle, onExport }: Props) {
  if (model.categories.length === 0) return <p className="muted">Nenhum elemento construtivo encontrado.</p>;
  return (
    <ul className="classes">
      {model.categories.map((g) => (
        <li key={g.category}>
          <label>
            <input type="checkbox" checked={!model.hidden.has(g.category)} disabled={!model.visible} onChange={() => onToggle(g)} />
            <span>{classLabel(g.category)}</span>
          </label>
          <small className="muted">{g.localIds.length}</small>
          <button className="link" title={`Exportar propriedades de ${g.category} para Excel (CSV)`} onClick={() => onExport(g)}>
            CSV
          </button>
        </li>
      ))}
    </ul>
  );
}
