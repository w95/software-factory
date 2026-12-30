import { useState } from "react";
import { Badge } from "../components/ui/badge.tsx";
import { CodeBlock } from "../components/ui/code-block.tsx";
import { TreeView, type TreeNode } from "../components/ui/tree-view.tsx";
import { FILES } from "../data.ts";
import { Icon, Page, Panel, Section } from "../parts.tsx";
import { stageName } from "../store.ts";
import type { Stage } from "../types.ts";

const FLOW: { id: Stage; who: string; makes: string; gates: string[]; you?: string; then?: string }[] = [
  { id: "define", who: "Analyst", makes: "Requirements and hidden tests", gates: ["Hidden tests notice the change"], you: "You approve the requirements" },
  { id: "plan", who: "Planner", makes: "Phases and tasks", gates: ["Safe order", "New packages exist"], you: "You approve the plan" },
  { id: "build", who: "One builder for each service", makes: "A change", gates: ["Tests", "Hidden tests", "Security scan", "Second agent"], then: "Opens a pull request" },
  { id: "ship", who: "No agent", makes: "The exact set of versions", gates: ["CI and comments"], you: "You approve the change", then: "Merges" },
  { id: "after-merge", who: "No agent", makes: "A look at the main branch", gates: ["CI on main"] },
];
const icon = <Icon name="file" />, TREE: TreeNode[] = [...["products", "stages", "roles"].map((d) => ({ id: d, label: d, icon: <Icon name="folder" />, children: FILES.filter((f) => f.path.startsWith(`${d}/`)).map((f) => ({ id: f.path, label: f.path.split("/")[1]!, icon })) })), { id: "factory.yaml", label: "factory.yaml", icon }];

export function Factory() {
  const [path, setPath] = useState("stages/build.yaml"), file = FILES.find((f) => f.path === path)!;
  return <Page title="Factory" lead="The factory is a folder of files. A change to it goes through a pull request, and runs that already work keep the version they started with.">
    <Section title="The path of a change"><ol className="flow">{FLOW.map((s) => <li key={s.id}><button type="button" aria-pressed={path === `stages/${s.id}.yaml`} onClick={() => setPath(`stages/${s.id}.yaml`)}><strong>{stageName(s.id)}</strong><span className="quiet">{s.who}</span><span>{s.makes}</span><ul>{s.gates.map((g) => <li key={g}><Icon name="check" size={12} />{g}</li>)}</ul>{s.you ? <Badge tone="warning" icon={<Icon name="person" size={12} />}>{s.you}</Badge> : null}{s.then ? <span className="then"><Icon name="arrow" size={13} />{s.then}</span> : null}</button></li>)}</ol><p className="quiet">When a check fails, the work goes back to the agent, two times at most. Then you are asked.</p></Section>
    <Section title="Files"><Panel className="explorer"><div className="tree"><TreeView aria-label="Factory files" items={TREE} defaultExpanded={["products", "stages", "roles"]} selected={path} onSelect={(id, n) => { if (!n.children) setPath(id); }} /></div><div className="viewer"><p>{file.about}</p><CodeBlock code={file.code} language={file.language} filename={file.path} showLineNumbers /></div></Panel></Section>
  </Page>;
}
