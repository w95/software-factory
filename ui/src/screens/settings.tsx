import { useState, type ReactNode } from "react";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent, CardFooter, CardHeader } from "../components/ui/card.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import { FormField } from "../components/ui/form-field.tsx";
import { IntegrationBeam } from "../components/ui/integration-beam.tsx";
import { NumberInput } from "../components/ui/number-input.tsx";
import { SegmentedControl } from "../components/ui/segmented-control.tsx";
import { Switch } from "../components/ui/switch.tsx";
import { TagInput } from "../components/ui/tag-input.tsx";
import { TimePicker } from "../components/ui/time-picker.tsx";
import { ToggleGroup } from "../components/ui/toggle-group.tsx";
import { LIMITS } from "../data.ts";
import { Icon, Made, Page, plural } from "../parts.tsx";
import { tell, useWorld } from "../store.ts";

const START = { month: LIMITS.month as number | null, places: LIMITS.places as number | null, repairs: 2 as number | null, hosts: ["registry.npmjs.org", "pypi.org"], packages: true, scan: true };
const EVENTS = [["wait", "A run waits for me"], ["fail", "A run failed"], ["merge", "A change was merged"], ["limit", "The month's limit is near"]] as const;
const tool = (name: string, icon: string) => ({ name, logo: <Icon name={icon} size={28} /> });
const Block = ({ title, about, foot, made, children }: { made?: boolean; title: string; about: string; foot?: ReactNode; children: ReactNode }) => <Card as="section"><CardHeader titleAs="h2" title={made ? <>{title}<Made /></> : title} description={about} /><CardContent><div className="form">{children}</div></CardContent>{foot ? <CardFooter>{foot}</CardFooter> : null}</Card>;

export function Settings() {
  const { live } = useWorld(), start: typeof START = live ? { ...START, month: live.month, places: live.places, repairs: live.repairs, hosts: live.hosts } : START;
  const [saved, setSaved] = useState(start), [edited, setNow] = useState(start), now = live ? start : edited, [slack, setSlack] = useState(true), [events, setEvents] = useState<string[]>(["wait", "fail"]), [quiet, setQuiet] = useState<[string | null, string | null]>(["20:00", "08:00"]), [days, setDays] = useState(["mon", "tue", "wed", "thu", "fri"]), [theme, setTheme] = useState(document.documentElement.dataset.theme ?? "auto");
  const put = (part: Partial<typeof START>) => setNow((n) => ({ ...n, ...part })), changed = (Object.keys(START) as (keyof typeof START)[]).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(saved[k])).length;
  const foot = live ? <p className="quiet">From the factory’s files. Change them there, then use “factory up”.</p> : <div className="form-end"><span>{changed ? `${plural(changed, "change")}, not proposed yet` : "Nothing changed"}</span><Button size="sm" variant="secondary" disabled={!changed} onClick={() => setNow(saved)}>Undo</Button><Button size="sm" disabled={!changed} onClick={() => { setSaved(now); tell("A pull request with your changes is open"); }}>Propose</Button></div>;
  return <Page title="Settings" lead={live ? "Limits and safety come from the factory’s files." : "Limits and safety are part of the factory’s files, so a change to them opens a pull request. The rest is yours and counts right away."}>
    <div className="settings">
      <Block title="Limits" about="The factory stops and asks at each of these." foot={foot}><div className="three"><NumberInput disabled={!!live} label="For a month" hint={live && now.month === null ? "No limit is set" : undefined} prefix="$" min={5} max={5000} step={5} value={now.month} onValueChange={(month) => put({ month })} /><NumberInput disabled={!!live} label="Places at the same time" min={1} max={live ? undefined : 20} value={now.places} onValueChange={(places) => put({ places })} /><NumberInput label="Repairs before I am asked" hint={live ? undefined : "Two at most"} disabled={!!live} min={0} max={live ? undefined : 2} value={now.repairs} onValueChange={(repairs) => put({ repairs })} /></div></Block>
      <Block title="Safety" about="What an agent can reach from its sandbox." foot={foot}><TagInput disabled={!!live} label="Addresses it may open" hint={live && !now.hosts.length ? "None, besides the gateway. Everything else is blocked, unless you approve it with a plan, for one run." : "Everything else is blocked, unless you approve it with a plan, for one run."} value={now.hosts} onChange={(hosts) => put({ hosts })} splitOnSpace validate={(t) => /^[\w-]+(\.[\w-]+)+$/.test(t) || "Write an address like example.com."} />{live ? null : <><Switch placement="end" label="Ask me about new packages" description="A plan that adds one says why." checked={now.packages} onChange={(e) => put({ packages: e.target.checked })} /><Switch placement="end" label="Stop when the security scan does not answer" description="“Could not check” never counts as passed." checked={now.scan} onChange={(e) => put({ scan: e.target.checked })} /></>}</Block>
      <Block title="Messages" made about="Where and when you hear from the factory."><Switch placement="end" label="Write to me in Slack" checked={slack} onChange={(e) => { setSlack(e.target.checked); tell(e.target.checked ? "You get messages in Slack" : "No more messages in Slack"); }} />
        <fieldset disabled={!slack}><legend>Tell me when</legend><div className="checks">{EVENTS.map(([id, label]) => <Checkbox key={id} variant="card" label={label} checked={events.includes(id)} onChange={(e) => setEvents(e.target.checked ? [...events, id] : events.filter((x) => x !== id))} />)}</div></fieldset>
        <div className="three"><TimePicker label="Quiet from" hourCycle={24} value={quiet[0]} onChange={(t) => setQuiet([t, quiet[1]])} disabled={!slack} /><TimePicker label="Until" hourCycle={24} value={quiet[1]} onChange={(t) => setQuiet([quiet[0], t])} disabled={!slack} /><FormField label="Days with messages">{(c) => <ToggleGroup aria-labelledby={c.labelId} size="sm" disabled={!slack} items={(["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).map((d) => ({ value: d, label: d[0]!.toUpperCase(), ariaLabel: { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" }[d] }))} value={days} onChange={setDays} />}</FormField></div></Block>
      <Block title="Look" about="Only for you, on this device."><SegmentedControl aria-label="Look" options={[{ value: "auto", label: "As the system" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} value={theme} onChange={(t) => { setTheme(t); if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; }} /></Block>
      <Block title="Connections" about="What goes in on the left, and what the factory uses on the right."><IntegrationBeam left={[tool("Your requests", "comment"), tool("Repositories", "pull"), tool("Factory files", "folder")]} right={[tool("Model gateway", "bolt"), tool("Sandboxes", "box"), tool("Vault", "lock")]} center={{ name: "Software factory", logo: <Icon name="factory" size={36} /> }} label="Requests, repositories and factory files go into the factory. It uses the model gateway, sandboxes and the vault." /></Block>
    </div>
  </Page>;
}
