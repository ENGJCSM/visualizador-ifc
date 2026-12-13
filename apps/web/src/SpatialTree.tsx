import type { SpatialNode } from "@vifc/viewer-core";
import { useState } from "react";

interface Props {
  roots: SpatialNode[];
  selectedId: number | null;
  onSelect: (localId: number) => void;
}

const label = (c: string | null) => (c ? c.replace(/^IFC/, "") : "—");

function Node({ node, depth, selectedId, onSelect }: { node: SpatialNode; depth: number } & Omit<Props, "roots">) {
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
        </span>
      </div>
      {open && hasChildren && (
        <ul>
          {node.children.map((c, i) => (
            <Node key={c.localId ?? `${c.category}-${i}`} node={c} depth={depth + 1} selectedId={selectedId} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function SpatialTree({ roots, selectedId, onSelect }: Props) {
  return (
    <div className="tree">
      <ul>
        {roots.map((r, i) => (
          <Node key={r.localId ?? i} node={r} depth={0} selectedId={selectedId} onSelect={onSelect} />
        ))}
      </ul>
    </div>
  );
}
