import { useState } from "react";
import { AgentTeam } from "../components/ui/agent-team.tsx";
import { Breadcrumb } from "../components/ui/breadcrumb.tsx";
import { Button } from "../components/ui/button.tsx";
import { FormField } from "../components/ui/form-field.tsx";
import { NumberInput } from "../components/ui/number-input.tsx";
import { ProgressTracker } from "../components/ui/progress-tracker.tsx";
import { Select } from "../components/ui/select.tsx";
import { Separator } from "../components/ui/separator.tsx";
import { TagInput } from "../components/ui/tag-input.tsx";
import { TextArea } from "../components/ui/text-area.tsx";
import { TextField } from "../components/ui/text-field.tsx";
import { Page, Panel } from "../parts.tsx";
import { addProject, useWorld } from "../store.ts";

const face = (color: string, d: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" fill="${color}"/><path d="${d}" fill="none" stroke="#fff" stroke-width="2.500" stroke-linecap="round" stroke-linejoin="round"/></svg>`)}`;
const TEAM: Parameters<typeof AgentTeam>[0]["members"] = [{ role: "Analyst", avatar: face("#2563d9", "M13 12h14M13 19h14M13 26h8") }, { role: "Builder", avatar: face("#b45309", "m16 14-6 6 6 6m8-12 6 6-6 6") }, { role: "Reviewer", avatar: face("#177a43", "m12 20 6 6 11-12") }];
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;

export function NewProject() {
  const { projects, live } = useWorld(), [told, setTold] = useState(""), [name, setName] = useState(""), [about, setAbout] = useState(""), [kind, setKind] = useState("existing"), [repos, setRepos] = useState<string[]>([]), [ask, setAsk] = useState<number | null>(3), [tried, setTried] = useState(false);
  const steps = [{ id: "name", label: "Give it a name", done: !!name.trim() }, { id: "about", label: "Say what it does", done: !!about.trim() }, { id: "repos", label: "Name its repositories", done: repos.length > 0 }, { id: "ask", label: "Set when to ask you", done: ask !== null }], ready = steps.every((s) => s.done);
  return <><Breadcrumb items={[{ label: "Projects", href: "#projects" }, { label: "Add a project" }]} /><div className="gap" /><Page title="Add a project" made lead={live ? "This form is not connected yet. Today a project is a file in the factory’s folder, put in force with “factory up”." : "The analyst reads the code first and describes what it is made of. You get that as a pull request, and nothing is built before you merge it."}>
    <div className="new"><Panel className="pad"><form className="form" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (!ready) return; const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project", id = base === "new" || projects.some((p) => p.id === base) ? `${base}-${projects.length + 1}` : base;
      addProject({ id, title: name.trim(), about: about.trim(), color: ["#7c3aed", "#be185d", "#0f766e"][projects.length % 3]!, budget: 10, askAt: ask!, instructions: told.trim(), files: [], flows: kind === "new" ? ["full", "feature", "change"] : ["feature", "change", "fault"], features: [], goal: { text: "No goal yet. The first run suggests one.", metric: "The goal", unit: "", goal: 0, weeks: [] }, components: repos.map((r) => ({ id: r.split("/")[1]!, repository: r, provides: [], uses: [], settings: [], secrets: [] })) }); location.hash = `projects/${id}`; }}>
      <TextField label="Name" placeholder="Pocket Notes" value={name} onChange={(e) => setName(e.target.value)} error={tried && !name.trim() ? "It needs a name." : undefined} />
      <TextArea label="What it does" placeholder="In a sentence or two" value={about} onChange={(e) => setAbout(e.target.value)} minRows={2} maxLength={400} error={tried && !about.trim() ? "One sentence is enough." : undefined} />
      <TextArea label="Instructions" placeholder="What every agent should know. You can add this later." value={told} onChange={(e) => setTold(e.target.value)} minRows={2} maxLength={4000} />
      <FormField label="Where it stands" hint="For a new one, the first run sets up tests and checks."><Select options={[{ value: "existing", label: "There is code already", description: "The factory works in its repositories" }, { value: "new", label: "It is new", description: "The factory starts with an empty repository" }]} value={kind} onChange={setKind} /></FormField>
      <Separator label="Code and money" />
      <TagInput label="Repositories" hint="One for each service, as owner/name. Press Enter after each." placeholder="example/pocket-notes" value={repos} onChange={setRepos} splitOnSpace validate={(t) => REPOSITORY.test(t) || "Write it as owner/name."} error={tried && !repos.length ? "Name at least one." : undefined} />
      <NumberInput label="Ask me before a run costs more than" prefix="$" min={0.5} max={50} step={0.5} value={ask} onValueChange={setAsk} />
      <div className="form-end"><Button type="button" variant="ghost" onClick={() => { location.hash = "projects"; }}>Cancel</Button><Button type="submit" disabled={!!live}>Let the analyst read it</Button></div>
    </form></Panel>
    <aside className="new-side"><ProgressTracker key={steps.map((s) => +s.done).join("")} title="What is needed" steps={steps} /><AgentTeam prompt="Read the code and describe the project" members={TEAM} label="A request goes to three agents: analyst, builder and reviewer" /></aside></div>
  </Page></>;
}
