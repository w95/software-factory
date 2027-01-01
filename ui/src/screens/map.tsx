import { Badge } from "../components/ui/badge.tsx";
import type { MapRow, ProductMap as Map } from "../types.ts";

/** What the agent says stands next to the words of the file that show it, so that both can be compared. */
const Row = ({ r }: { r: MapRow }) => <li><strong>{r.name}</strong><span>{r.text ? <code>{r.text}</code> : null}{r.says ? <q className="verbatim">{r.says}</q> : null}{r.from ? <span className="quiet">{r.from}</span> : null}</span></li>;
const Plain = ({ title, rows }: { title: string; rows: MapRow[] }) => <section><h3>{title}</h3><ul>{rows.map((r, n) => <li key={n}><strong>{r.name}</strong><span>{r.text}</span></li>)}</ul></section>;
/** What nobody could find out comes first: a person has to fill it in, or to know about it. */
export const ProductMap = ({ map }: { map: Map }) => <div className="product-map">
  {map.told ? <section><h3>What the surveyor was told</h3><p className="told">{map.told}</p></section> : null}
  {map.unknown.length ? <Plain title="Not known" rows={map.unknown} /> : null}
  {map.parts.map((p) => <section key={p.id}><h3>{p.id} <Badge>{p.kind}</Badge></h3><p>{p.about}</p><p className="quiet">{p.code}</p><ul><Row r={{ name: "What it is", text: "", from: p.from, says: p.says }} /></ul>
    {p.groups.map((g) => <div key={g.title}><h4>{g.title}</h4><ul>{g.rows.map((r, n) => <Row key={n} r={r} />)}</ul></div>)}</section>)}
  {map.left.length ? <Plain title="Left out" rows={map.left} /> : null}</div>;
