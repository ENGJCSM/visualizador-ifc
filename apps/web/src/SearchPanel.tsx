import { searchTree } from "@vifc/viewer-core";
import { useMemo } from "react";
import type { ModelState } from "./App";
import { classLabel } from "./format";

const LIMIT = 200;

export function SearchPanel({ models, query, onPick }: { models: ModelState[]; query: string; onPick: (modelId: string, localId: number) => void }) {
  const results = useMemo(
    () => models.flatMap((m) => searchTree(m.tree, query, LIMIT).map((node) => ({ model: m, node }))).slice(0, LIMIT),
    [models, query],
  );
  if (results.length === 0) return <p className="muted">Nada encontrado para “{query}”.</p>;
  return (
    <>
      <p className="muted">
        {results.length >= LIMIT ? `Primeiros ${LIMIT} resultados` : `${results.length} resultado(s)`}
      </p>
      <ul className="results">
        {results.map(({ model, node }) => (
          <li key={`${model.id}:${node.localId}`} onClick={() => onPick(model.id, node.localId!)}>
            <span>{node.name ?? "(sem nome)"}</span>
            <small className="muted">
              {classLabel(node.category)} #{node.localId}
              {models.length > 1 ? ` · ${model.name}` : ""}
            </small>
          </li>
        ))}
      </ul>
    </>
  );
}
