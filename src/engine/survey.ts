import { showsSecret } from "../quality/map.mjs";
import { repairs } from "./system.ts";
import type { Definition, Survey } from "./types.ts";

/** A repository on GitHub, or a path to one on this machine. */
const REPOSITORY = /^(?:[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.{1,2}$)[\w.-]+|\.{0,2}\/[\w@./-]+)$/;
/** Long enough for a few plain lines. A person reads them again next to the map. */
const WORDS = 2000;
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
/** All that a product file can say before anybody knows what is in its repositories. What people ask for can be collected already. */
const OPEN = ["id", "title", "origin", "requests", "survey"];

/**
 * Reads the "survey" of a product that exists already and has no map yet. Each repository becomes one component without commands, so the
 * runner can place its code like any other. A person names the hosts here: what a repository says never opens a way to the network.
 */
export function readSurvey(where: string, p: Record<string, any>, errors: string[]): { survey: Survey; components: Record<string, object> } | null {
  if (p.survey === undefined) return null;
  const s = p.survey, at = `${where} survey`, texts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
  for (const k of Object.keys(p)) if (!OPEN.includes(k)) errors.push(k === "components" ? `${where}: has "components" and "survey". Before the map only "survey", and after it only "components"` : `${where}: "${k}" comes after the map. Until then only ${OPEN.join(", ")}`);
  if (p.origin !== "existing") errors.push(`${where}: only a product with "origin: existing" can have a survey`);
  if (s === null || typeof s !== "object" || Array.isArray(s)) { errors.push(`${at}: must be a mapping`); return { survey: { repositories: [], hosts: [], image: "" }, components: {} }; }
  for (const k of Object.keys(s)) if (!["repositories", "hosts", "image", "about"].includes(k)) errors.push(`${at}: unknown field "${k}"`);
  const repositories: string[] = texts(s.repositories) ? s.repositories : [], hosts: string[] = texts(s.hosts) ? s.hosts : [];
  if (!repositories.length) errors.push(`${at}.repositories: name at least one`);
  for (const r of repositories) if (!REPOSITORY.test(r)) errors.push(`${at}.repositories: "${r}" is not a name like owner/repository`);
  if (new Set(repositories.map((r) => r.toLowerCase())).size < repositories.length) errors.push(`${at}.repositories: one is named twice`);
  if (s.hosts !== undefined && !texts(s.hosts)) errors.push(`${at}.hosts: must be a list of names`);
  for (const h of hosts) if (!HOST.test(h)) errors.push(`${at}.hosts: "${h}" is not the name of a package registry, such as pypi.org`);
  if (s.image !== undefined && typeof s.image !== "string") errors.push(`${at}.image: must be the name of an image`);
  const about = typeof s.about === "string" ? s.about.trim() : "";
  if (s.about !== undefined && !about) errors.push(`${at}.about: must be a few plain lines for the surveyor. Leave it out if there is nothing to say`);
  if (about.length > WORDS) errors.push(`${at}.about: at most ${WORDS} characters, and it has ${about.length}`);
  if (/[\u0000-\u0009\u000b-\u001f\u007f]/.test(about)) errors.push(`${at}.about: only plain lines, without tabs and other signs that cannot be seen`);
  if (showsSecret(about)) errors.push(`${at}.about: this looks like the value of a secret. An agent and its model read these lines, so give only names`);
  const image = typeof s.image === "string" ? s.image : "", components: Record<string, object> = {};
  const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "repository";
  for (const r of repositories) {
    const parts = r.split("/").filter((x) => x && !/^\.+$/.test(x)), short = slug(parts.at(-1) ?? ""); let id = short in components ? slug(parts.slice(-2).join("-")) : short;
    for (let n = 2; id in components; n++) id = `${short}-${n}`;
    components[id] = { kind: "other", repository: r, image };
  }
  // Without it the survey is the same as before there was such a field, so nothing that compares two of them sees a change.
  return { survey: { repositories, hosts, image, ...(about ? { about } : {}) }, components };
}

/** What must be true of every stage that makes a map. */
export function surveyErrors(d: Pick<Definition, "stages" | "pipelines">): string[] {
  const errors: string[] = [];
  for (const s of Object.values(d.stages)) {
    const at = `stages/${s.id}.yaml`, tried = s.gates.find((g) => g.check === "map-tried");
    if (s.output !== MAP) { if (tried) errors.push(`${at}: the check map-tried belongs to a stage that outputs ${MAP}`); continue; }
    if (s.per !== "run" || !s.role) errors.push(`${at}: a map is made once in a run, by a role`);
    if (s.approval !== "always") errors.push(`${at}: a person approves the map, so it needs "approval: always"`);
    if (s.effects.length) errors.push(`${at}: a map changes nothing, so it has no effects`);
    if (tried?.id !== "map-tried" || tried.level !== "overridable") errors.push(`${at}: needs the gate { id: map-tried, check: map-tried, level: overridable }, which looks up every fact and tries the commands`);
  }
  for (const [name, ids] of Object.entries(d.pipelines)) if (ids.length > 1 && ids.some((id) => d.stages[id]?.output === MAP)) errors.push(`pipelines.${name}: a map is the only stage of its path, because the product file changes after it`);
  return errors;
}

/** The output of the stage that maps an existing product. */
export const MAP = "component_map";
/** Why this product cannot take this path. Null if it can. */
export function refusal(d: Pick<Definition, "products" | "pipelines" | "stages">, product: string, pipeline: string): string | null {
  if (repairs(d, pipeline)) return `"${pipeline}" repairs a fault of the live product. Start it from the page Faults, or with "factory faults start ID"`;
  const maps = (name: string) => d.pipelines[name]!.every((id) => d.stages[id]?.output === MAP), survey = d.products[product]!.survey;
  if (survey && !maps(pipeline)) { const ways = Object.keys(d.pipelines).filter(maps); return `Nobody has mapped "${product}" yet, so "${pipeline}" cannot start. ${ways.length ? `Start "${ways[0]}" first` : `This factory needs a path with one stage that outputs ${MAP}`}, approve the map, and put the product file that it gives into the factory folder`; }
  if (!survey && maps(pipeline)) return `"${product}" has its components already, so there is nothing to map. "${pipeline}" is for a product file with "survey"`;
  return null;
}
