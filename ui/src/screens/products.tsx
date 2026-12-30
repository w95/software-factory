import { Badge, type BadgeTone } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardFooter, CardHeader } from "../components/ui/card.tsx";
import { HoverCard } from "../components/ui/hover-card.tsx";
import { TipsPanel } from "../components/ui/tips-panel.tsx";
import { Tooltip } from "../components/ui/tooltip.tsx";
import { PRODUCTS } from "../data.ts";
import { Icon, Page, plural } from "../parts.tsx";
import { tell, useWorld, usd } from "../store.ts";
import type { Product } from "../types.ts";

/** The name of something one component offers. Resting on it shows who offers and who uses it. */
function Offer({ name, product, tone }: { name: string; product: Product; tone?: BadgeTone }) {
  const by = product.components.find((c) => c.provides.includes(name)), used = product.components.filter((c) => c.uses.includes(name)).map((c) => c.id);
  return <HoverCard width={270} content={<div className="peek"><strong>{name}</strong><span>Offered by {by?.id ?? "nobody"}</span><span>{used.length ? `Used by ${used.join(" and ")}` : "No other service uses it"}</span><span className="quiet">{used.length ? "A change to it is built first, and its users are tested with it." : "A change to it breaks no other service."}</span></div>}><button type="button" className="offer"><Badge tone={tone}>{name}</Badge></button></HoverCard>;
}
const TIPS = [
  { id: "scan", title: "Scan more", description: "The mailer has no security scan yet.", action: "Turn on", doneLabel: "Prepared", primary: true, onAction: () => tell("A pull request for the factory’s files is prepared") },
  { id: "tests", title: "Test services together", description: "Orders and payments are only tested apart.", action: "Add a joint test", doneLabel: "Prepared", onAction: () => tell("A pull request for the factory’s files is prepared") },
  { id: "notes", title: "Refresh a note", description: "One note about the basket is out of date.", action: "Show it", doneLabel: "Opened", onAction: () => { location.hash = "lessons"; } },
];
export function Products() {
  const { runs } = useWorld();
  return <Page title="Products" lead="What each product is made of. The factory uses this to work out what a change can break and what must go first." action={<Button icon={<Icon name="plus" />} onClick={() => { location.hash = "products/new"; }}>Add a product</Button>}>
    <div className="cards">{PRODUCTS.map((p) => { const mine = runs.filter((r) => r.product === p.id); return <Card key={p.id} as="section">
      <CardHeader titleAs="h2" icon={<Icon name="products" size={18} />} title={p.title} description={p.about} action={<a href={`#runs/${p.id}`}>{plural(mine.length, "run")}</a>} />
      <CardContent><div className="scroll"><table className="table"><thead><tr><th>Component</th><th>Offers</th><th>Uses</th><th>Settings</th><th><Tooltip content="The factory's files hold names only. Values stay in the vault."><button type="button" className="hint">Secrets</button></Tooltip></th></tr></thead><tbody>{p.components.map((c) => <tr key={c.id}><th scope="row"><strong>{c.id}</strong><span className="quiet">{c.repository}</span></th><td>{c.provides.length ? c.provides.map((x) => <Offer key={x} name={x} product={p} tone="info" />) : <span className="quiet">Nothing</span>}</td><td>{c.uses.length ? c.uses.map((x) => <Offer key={x} name={x} product={p} />) : <span className="quiet">Nothing</span>}</td><td>{c.settings.map((x) => <code key={x}>{x}</code>)}</td><td>{c.secrets.length ? c.secrets.map((x) => <code key={x}>{x}</code>) : <span className="quiet">None</span>}</td></tr>)}</tbody></table></div></CardContent>
      <CardFooter>You are asked before a run costs more than {usd(p.askAt)}. {plural(mine.filter((r) => !r.ended).length, "run")} open, {mine.filter((r) => r.state === "finished").length} merged.</CardFooter>
    </Card>; })}<TipsPanel title="Make the factory better" tips={TIPS} /></div>
  </Page>;
}
