import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Badge } from "./components/ui/badge.tsx";
import { IconButton } from "./components/ui/icon-button.tsx";
import { DropdownMenu } from "./components/ui/dropdown-menu.tsx";
import { LIMITS, NOW } from "./data.ts";
import { Icon } from "./parts.tsx";
import { Costs } from "./screens/costs.tsx";
import { Factory } from "./screens/factory.tsx";
import { Home } from "./screens/home.tsx";
import { Lessons } from "./screens/lessons.tsx";
import { Products } from "./screens/products.tsx";
import { RunPage } from "./screens/run.tsx";
import { Runs } from "./screens/runs.tsx";
import { hush, placesUsed, spentIn, undo, usd, useWorld } from "./store.ts";
import "./style.css";

const LINKS = [["home", "Home"], ["runs", "Runs"], ["products", "Products"], ["lessons", "Lessons"], ["costs", "Costs"], ["factory", "Factory"]] as const;

function useHash() {
  const read = () => location.hash.slice(1) || "home";
  const [at, set] = useState(read);
  useEffect(() => { const on = () => { set(read()); scrollTo(0, 0); }; addEventListener("hashchange", on); return () => removeEventListener("hashchange", on); }, []);
  return at;
}

function App() {
  const w = useWorld(), at = useHash(), run = w.runs.find((r) => r.id === at), page = run ? "runs" : LINKS.some(([id]) => id === at) ? at : "home";
  const waiting = w.runs.filter((r) => r.question).length, spent = spentIn(w.runs, NOW.slice(0, 7)), used = placesUsed(w.runs);
  useEffect(() => { document.title = `${waiting ? `(${waiting}) ` : ""}${run?.title ?? LINKS.find(([id]) => id === page)![1]} · Software factory`; }, [waiting, run, page]);
  useEffect(() => { if (!w.said) return; const t = setTimeout(hush, w.said.undo ? 8000 : 5000); return () => clearTimeout(t); }, [w.said]);
  const count = (id: string) => (id === "home" ? waiting : id === "lessons" ? w.lessons.length : 0);
  const link = ([id, name]: readonly [string, string]) => <a key={id} href={`#${id}`} aria-current={page === id ? "page" : undefined}><Icon name={id} size={18} /><span>{name}</span>{count(id) ? <Badge count={count(id)} tone={id === "home" ? "warning" : "neutral"} aria-label={`${count(id)} waiting`} /> : null}</a>;
  return <div className="app">
    <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")!.focus(); }}>Skip to the content</a>
    <aside className="side">
      <a className="brand" href="#home"><span><Icon name="factory" size={17} /></span>Software factory</a>
      <nav aria-label="Pages">{LINKS.map(link)}</nav>
      <div className="use"><p><span>Places in use</span><strong>{used} of {LIMITS.places}</strong></p><p><span>December</span><strong>{usd(spent)} of ${LIMITS.month}</strong></p><p className="made-up">Preview with made-up data. Nothing here is connected.</p></div>
    </aside>
    <main id="main" tabIndex={-1}><p className="made-up small-only">Preview with made-up data. Nothing here is connected.</p>
      {run ? <RunPage key={run.id} run={run} /> : page === "runs" ? <Runs /> : page === "products" ? <Products /> : page === "lessons" ? <Lessons /> : page === "costs" ? <Costs /> : page === "factory" ? <Factory /> : <Home />}
    </main>
    <nav className="bottom" aria-label="Pages">{LINKS.filter(([id]) => ["home", "runs", "lessons", "costs"].includes(id)).map(link)}
      <DropdownMenu align="end" side="top" items={LINKS.filter(([id]) => ["products", "factory"].includes(id)).map(([id, name]) => ({ label: name, icon: <Icon name={id} />, onSelect: () => { location.hash = id; } }))} trigger={({ triggerProps }) => <button type="button" className="more" {...triggerProps}><Icon name="dots" size={18} /><span>More</span></button>} /></nav>
    <div className="said" role="status">{w.said ? <div key={w.said.n}><span>{w.said.text}</span>{w.said.undo ? <button type="button" onClick={undo}>Undo</button> : null}<IconButton size="sm" icon={<Icon name="cross" size={14} />} label="Close" onClick={hush} /></div> : null}</div>
  </div>;
}
createRoot(document.getElementById("root")!).render(<App />);
