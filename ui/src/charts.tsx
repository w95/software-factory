import { useId, useState, type ReactNode } from "react";

/** A chart in a figure. The title line shows the value under the pointer, and the same numbers can be read as a table. */
export function Chart({ title, said, legend, head, rows, tool, children }: { title: string; tool?: ReactNode; said?: ReactNode; legend?: { name: string; tone: 1 | 2 | 3 }[]; head: string[]; rows: (string | number)[][]; children: ReactNode }) {
  const [table, setTable] = useState(false);
  return <figure className="chart"><figcaption><span><strong>{title}</strong><span className="chart-said">{said}</span></span><span className="chart-tools">{tool}<button type="button" aria-pressed={table} onClick={() => setTable(!table)}>{table ? "Chart" : "Table"}</button></span></figcaption>
    {legend && !table ? <ul className="legend">{legend.map((l) => <li key={l.name}><i className={`tone${l.tone}`} />{l.name}</li>)}</ul> : null}
    {table ? <div className="scroll chart-table"><table className="table nums all"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => (j ? <td key={j}>{c}</td> : <th key={j} scope="row">{c}</th>))}</tr>)}</tbody></table></div> : children}</figure>;
}

/** One line towards a goal. The dashed line is the goal. */
export function LineChart({ label, unit = "", goal, points, prefix = "" }: { label: string; unit?: string; goal?: number; prefix?: string; points: { x: string; y: number }[] }) {
  const [at, setAt] = useState<number | null>(null), id = useId(), W = 600, H = 170, top = Math.max(goal ?? 0, ...points.map((p) => p.y)) * 1.12 || 1, show = (n: number) => `${prefix}${n}${unit}`;
  const px = (i: number) => (points.length < 2 ? W / 2 : (i / (points.length - 1)) * W), py = (y: number) => H - (y / top) * H, one = at === null ? null : points[at]!, last = points.at(-1);
  if (!last) return <p className="quiet">No numbers yet. They begin when the first version is live.</p>;
  return <Chart title={label} said={one ? `${one.x}: ${show(one.y)}` : `Now ${show(last.y)}${goal === undefined ? "" : `, the goal is ${show(goal)}`}`} head={["When", label]} rows={points.map((p) => [p.x, show(p.y)])}>
    <div className="line" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={points.length - 1} aria-valuenow={at ?? points.length - 1} aria-valuetext={`${(one ?? last).x}: ${show((one ?? last).y)}`} onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0; if (d) { e.preventDefault(); setAt(Math.max(0, Math.min(points.length - 1, (at ?? points.length - 1) + d))); } }} onBlur={() => setAt(null)} onPointerLeave={() => setAt(null)} onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - b.left) / b.width) * (points.length - 1))))); }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="fade-a" /><stop offset="1" className="fade-b" /></linearGradient></defs>
        {goal === undefined ? null : <line className="goal-line" x1="0" x2={W} y1={py(goal)} y2={py(goal)} />}<path fill={`url(#${id})`} d={`M${px(0)} ${H}L${points.map((p, i) => `${px(i)} ${py(p.y)}`).join("L")}L${px(points.length - 1)} ${H}Z`} /><path className="stroke" d={`M${points.map((p, i) => `${px(i)} ${py(p.y)}`).join("L")}`} />{at === null ? null : <line className="cross" x1={px(at)} x2={px(at)} y1="0" y2={H} />}</svg>
      <i className="dot" style={{ left: `${px(at ?? points.length - 1) / W * 100}%`, top: `${(py((one ?? last).y) / H) * 100}%` }} />{goal === undefined ? null : <span className="goal-tag" style={{ top: `${(py(goal) / H) * 100}%` }}>Goal {show(goal)}</span>}
    </div><p className="ends"><span>{points[0]!.x}</span><span>{last.x}</span></p></Chart>;
}

export interface Bar { name: string; href?: string; parts: number[] }
/** Lying bars, one for each thing. With several parts, they stand in one line with a gap between them. */
export function Bars({ title, said, bars, legend, show, tool }: { title: string; tool?: ReactNode; said?: string; bars: Bar[]; legend?: string[]; show: (n: number) => string }) {
  const [at, setAt] = useState<number | null>(null), sum = (b: Bar) => b.parts.reduce((a, n) => a + n, 0), top = Math.max(0.001, ...bars.map(sum)), one = at === null ? null : bars[at]!;
  return <Chart title={title} tool={tool} said={one ? `${one.name}: ${legend ? one.parts.map((n, i) => `${legend[i]!.toLowerCase()} ${show(n)}`).join(", ") : show(sum(one))}` : said} legend={legend?.map((name, i) => ({ name, tone: (i + 1) as 1 | 2 | 3 }))} head={["", ...(legend ?? ["Value"])]} rows={bars.map((b) => [b.name, ...b.parts.map(show)])}>
    <ul className="lying" onPointerLeave={() => setAt(null)}>{bars.map((b, i) => <li key={b.name} onPointerEnter={() => setAt(i)}>{b.href ? <a href={b.href}>{b.name}</a> : <span>{b.name}</span>}<span className="lane">{b.parts.map((n, j) => (n ? <i key={j} className={`tone${j + 1}`} style={{ width: `${(100 * n) / top}%` }} /> : null))}</span><strong>{show(sum(b))}</strong></li>)}</ul></Chart>;
}

/** Standing bars over time, one hue. */
export function Columns({ title, said, columns, show, limit }: { title: string; said?: ReactNode; columns: { name: string; value: number; tick?: string; more?: string }[]; show: (n: number) => string; limit?: number }) {
  const [at, setAt] = useState<number | null>(null), top = Math.max(0.001, limit ?? 0, ...columns.map((c) => c.value)), one = at === null ? null : columns[at]!;
  return <Chart title={title} said={one ? `${one.name}: ${show(one.value)}${one.more ? `, ${one.more}` : ""}` : said} head={["When", "Value"]} rows={columns.filter((c) => c.value).map((c) => [c.name, show(c.value)])}>
    <div className="bars" onPointerLeave={() => setAt(null)}>{columns.map((c, i) => <button type="button" key={c.name} aria-label={`${c.name}: ${show(c.value)}`} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={() => setAt(i)}><i style={{ height: `${(100 * c.value) / top}%` }} /><span className={c.tick && c.tick.length > 2 ? "word" : undefined}>{c.tick ?? ""}</span></button>)}</div></Chart>;
}
export const Meter = ({ part, label }: { part: number; label: string }) => <span className={part > 0.85 ? "meter near" : "meter"} role="img" aria-label={label}><i style={{ width: `${Math.min(100, part * 100)}%` }} /></span>;
export const Stat = ({ name, value, more, good }: { name: string; value: ReactNode; more?: string; good?: boolean }) => <div className="stat"><span>{name}</span><strong>{value}</strong>{more ? <span className={good === undefined ? "quiet" : good ? "good" : "bad"}>{more}</span> : null}</div>;
