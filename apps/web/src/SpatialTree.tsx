import type { SpatialNode, StoreyRow } from "@vifc/viewer-core";
import { classLabel, fmtFixed } from "./format";
import { useState } from "react";

interface Props {
  roots: SpatialNode[];
  storeys?: StoreyRow[];
  selectedId: number | null;
  onSelect: (localId: number) => void;
}

const label = classLabel;

function Node({ node, depth, selectedId, onSelect, storeys }: { node: SpatialNode; depth: number } & Omit<Props, "roots">) {
  const [open, setOpen] = useState(depth < 3);
  const hasChildren = node.children.length > 0;
  const selected = node.localId !== null && node.localId === selectedId;
  return (
    <li>
      <div className={`tree-row${selected ? " selected" : ""}`} style={{ paddingLeft: depth * 12 }}>
        <button className="twisty" disabled={!hasChildren} onClick={() => setOpen(!open)}>
          {hasChildren ? (open ? "▾" : "▸") : "·"}
        </button>
        <span onClick={() => node.localId !== null && onSelect(node.localId)}>
          {node.name ?? label(node.category)}
          {node.name && <small className="muted"> {label(node.category)}</small>}
          {hasChildren && <small className="muted"> ({node.children.length})</small>}
          {node.category === "IFCBUILDINGSTOREY" && (() => {
            const s = storeys?.find((x) => x.localId === node.localId);
            return s && s.elevationM !== null ? <small className="elev"> {s.elevationM > 0 ? "+" : ""}{fmtFixed(s.elevationM)} m</small> : null;
          })()}
        </span>
      </div>
      {open && hasChildren && (
        <ul>
          {node.children.map((c, i) => (
            <Node key={c.localId ?? `${c.category}-${i}`} node={c} depth={depth + 1} selectedId={selectedId} onSelect={onSelect} storeys={storeys} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function SpatialTree({ roots, selectedId, onSelect, storeys }: Props) {
  return (
    <div className="tree">
      <ul>
        {roots.map((r, i) => (
          <Node key={r.localId ?? i} node={r} depth={0} selectedId={selectedId} onSelect={onSelect} storeys={storeys} />
        ))}
      </ul>
    </div>
  );
}
