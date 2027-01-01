import { NOW } from "./data.ts";
import { ask, post, REAL, start, tell } from "./store.ts";
import type { Asked, RequestGroup } from "./types.ts";

/** What people asked for. Only the page "Requests" reads it, because it can be long. In the preview it is made up. */
const issue = (id: number, title: string, comments = 0, open = true) => ({ id: `made#${id}`, name: `#${id}`, url: "#requests", title, open, comments });
const group = (product: string, wording: string, kind: RequestGroup["kind"], suggestion: RequestGroup["suggestion"], why: string, issues: RequestGroup["issues"], more: Partial<RequestGroup> = {}): RequestGroup => ({ id: issues[0]!.id, product, mark: "made", wording, sorted: true, kind, suggestion, why, open: issues.some((i) => i.open), hidden: false, issues, ...more });
let made: Asked[] = [
  { product: "notes", sources: [{ name: "example/pocket-notes", read: NOW }], unsorted: 1, failed: 0, groups: [
    group("notes", "Share a note with somebody who has no account", "wish", "research", "Several people ask for it, but each of them for another reason.", [issue(41, "Public link for a note", 9), issue(57, "Let my brother read my shopping list", 2), issue(63, "Sharing without sign-up"), issue(38, "Export a note as a web page", 4, false)]),
    group("notes", "The search fails when the words are in quotes", "fault", "run", "It says exactly what to do to see the fault.", [issue(66, "Search: error 500 with quotes", 3), issue(70, "Can't search for \"exact words\"")]),
    group("notes", "Order the notebooks by hand", "wish", "run", "It is small, and clear when it is done.", [issue(52, "Drag and drop for notebooks", 5)], { built: { run: "run-1038", sure: false } }),
    group("notes", "How to move all notes to another phone", "question", "nothing", "The help page answers it already.", [issue(60, "New phone, where are my notes?", 1)]),
    group("notes", "Widget is empty after the update", null, null, "", [issue(71, "Widget is empty after the update")], { sorted: false }),
  ] },
  { product: "shop", sources: [{ name: "example/corner-shop", read: NOW, trouble: "GitHub did not answer (502)" }], unsorted: 0, failed: 0, groups: [group("shop", "Pay with an invoice", "wish", "run", "It names the customers and the limit.", [issue(12, "Invoice for companies", 6)])] },
];
export const readAsked = (): Promise<Asked[]> => (REAL ? ask<Asked[]>("data/requests") : Promise.resolve(made));
const change = (g: RequestGroup, to: (g: RequestGroup) => RequestGroup[]) => { made = made.map((a) => (a.product === g.product ? { ...a, groups: a.groups.flatMap((x) => (x.id === g.id ? to(x) : [x])) } : a)); };
/** Hides a group, shows it again, or takes one issue out of it. The factory refuses it if the group is another one by now. */
export async function sortOut(what: "apart" | "hide" | "show", g: RequestGroup, id = g.id): Promise<void> {
  const said = { apart: "Taken out. It stays a request of its own.", hide: "Hidden. You find it under “Not now”.", show: "It is back in the list" }[what];
  if (REAL) try { await post(`requests/${what}`, { product: g.product, id, mark: g.mark }); } catch (e) { return tell((e as Error).message); }
  else change(g, (x) => (what !== "apart" ? [{ ...x, hidden: what === "hide" }] : [{ ...x, id: x.issues.find((i) => i.id !== id)!.id, issues: x.issues.filter((i) => i.id !== id) }, { ...x, id, issues: x.issues.filter((i) => i.id === id), wording: x.issues.find((i) => i.id === id)!.title, sorted: false, kind: null, suggestion: null, why: "" }]));
  tell(said);
}
/** Only for the preview: a run that begins with a group. */
export function pretend(g: RequestGroup, words: string, flow: string): string { const id = start(words, g.product, flow); change(g, (x) => [{ ...x, run: id }]); return id; }
