import type { ModelState } from "./App";
import { fmtFixed } from "./format";

const m = (v: number | null) => (v === null ? "—" : fmtFixed(v));
const signed = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${fmtFixed(v)}`);

export function StoreysPanel({ model, onPick }: { model: ModelState; onPick: (localId: number) => void }) {
  if (model.storeys.length === 0) return <p className="muted">O arquivo não declara pavimentos (IfcBuildingStorey).</p>;
  return (
    <>
      <table className="storeys">
        <thead>
          <tr>
            <th>Pavimento</th>
            <th className="num">Cota (m)</th>
            <th className="num">Altura (m)</th>
            <th className="num">Elem.</th>
          </tr>
        </thead>
        <tbody>
          {[...model.storeys].reverse().map((s) => (
            <tr key={s.localId} onClick={() => onPick(s.localId)} title="Clique para isolar este pavimento">
              <td>{s.name}</td>
              <td className="num">{signed(s.elevationM)}</td>
              <td className="num">{m(s.heightM)}</td>
              <td className="num">{s.elements}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        Cota: atributo Elevation do IFC. Altura: piso a piso até o pavimento acima. Elementos: inclui as partes de conjuntos. Unidade de comprimento do arquivo: {model.units.length.label}.
      </p>
    </>
  );
}
