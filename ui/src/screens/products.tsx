import { Badge } from "../components/ui/badge.tsx";
import { PRODUCTS } from "../data.ts";
import { Page, Panel, plural, Section } from "../parts.tsx";
import { useWorld, usd } from "../store.ts";

export function Products() {
  const { runs } = useWorld();
  return <Page title="Products" lead="What each product is made of. The factory uses this to work out what a change can break and what must go first.">
    {PRODUCTS.map((p) => { const mine = runs.filter((r) => r.product === p.id); return <Section key={p.id} title={p.title} end={<span className="quiet">{plural(mine.filter((r) => !r.ended).length, "open run")}, {mine.filter((r) => r.state === "finished").length} merged</span>}>
      <p className="quiet section-lead">{p.about} You are asked before a run costs more than {usd(p.askAt)}.</p>
      <Panel><div className="scroll"><table className="table"><thead><tr><th>Component</th><th>Offers</th><th>Uses</th><th>Settings</th><th>Secrets, names only</th></tr></thead><tbody>{p.components.map((c) => <tr key={c.id}><th scope="row"><strong>{c.id}</strong><span className="quiet">{c.repository}</span></th><td>{c.provides.length ? c.provides.map((x) => <Badge key={x} tone="info">{x}</Badge>) : <span className="quiet">Nothing</span>}</td><td>{c.uses.length ? c.uses.map((x) => <Badge key={x}>{x}</Badge>) : <span className="quiet">Nothing</span>}</td><td>{c.settings.map((x) => <code key={x}>{x}</code>)}</td><td>{c.secrets.length ? c.secrets.map((x) => <code key={x}>{x}</code>) : <span className="quiet">None</span>}</td></tr>)}</tbody></table></div></Panel></Section>; })}
  </Page>;
}
