import type { Run } from "./types.ts";

/** Made-up work in the stages around building: research, design, a fault in the live product, and a result. */
export const CYCLE: Run[] = [
  {
    id: "run-1051", title: "Why people leave the basket", request: "Many people fill a basket and leave. Find out why, and what we should fix first.", product: "shop", flow: "full", state: "waiting", stage: "research", started: "2026-12-30T08:02:00Z",
    costs: { research: 0.46 }, question: { kind: "problem", version: "5c02e9b1f7a4", since: "2026-12-30T08:31:00Z", title: "Which problem should be solved?", reason: "Three problems explain most of it. Your choice becomes the requirements, without typing it again." },
    problems: [
      { id: "p1", title: "The shipping cost comes too late", text: "People see it only on the last page. Most of those who leave do so there.", people: "41% of all left baskets", sources: [{ from: "Usage, December", says: "2,310 of 5,630 left baskets end on the payment page" }, { from: "Support, 18 messages", says: "“I only saw the shipping at the very end”" }] },
      { id: "p2", title: "People must make an account first", text: "A quarter stops at the form that asks for a password.", people: "24% of all left baskets", sources: [{ from: "Usage, December", says: "1,350 people leave on the sign-up page" }, { from: "Issue 212", says: "“Let me order as a guest”" }] },
      { id: "p3", title: "The basket is empty on another device", text: "It lives in one browser. People who switch to a computer start again.", people: "About 9%, with less proof", sources: [{ from: "Support, 5 messages", says: "“My basket was gone at home”" }] },
    ],
    evidence: [{ name: "Sources and quotes", stage: "research", size: "31 kB", print: "77d0a1" }, { name: "Usage numbers", stage: "research", size: "8 kB", print: "19be44" }],
    log: [
      { at: "2026-12-30T08:02:00Z", stage: "research", tone: "person", text: "You started the run" },
      { at: "2026-12-30T08:19:00Z", stage: "research", tone: "work", text: "The researcher read 23 messages, 6 issues and the usage numbers", cost: 0.46 },
      { at: "2026-12-30T08:30:00Z", stage: "research", tone: "pass", text: "Every source opens and supports its claim" },
      { at: "2026-12-30T08:31:00Z", stage: "research", tone: "hold", text: "Waits for your choice" },
    ],
  },
  {
    id: "run-1048", title: "A map with the birds near you", request: "The first working version of Bird Atlas: open it, see a map with the birds that were seen near you.", product: "atlas", flow: "full", state: "waiting", stage: "design", started: "2026-12-29T14:10:00Z",
    costs: { research: 0.31, define: 0.24, design: 0.62 }, waited: 31, question: { kind: "design", version: "d3f81c6e0b92", since: "2026-12-30T09:55:00Z", title: "Approve the design?", reason: "Four screens, with every state a person can meet. The finished change is later compared with these pictures." },
    sketches: [
      { name: "Map", blocks: ["field", "map", "button"], note: "Opens where you are. Each dot is a bird from the last seven days." },
      { name: "A bird", blocks: ["photo", "text", "list"], note: "Name, picture, and when it was seen." },
      { name: "No birds here", blocks: ["field", "empty", "button"], note: "Says so, and offers a wider area." },
      { name: "Location is off", blocks: ["text", "field", "map"], note: "Works without it. You type a place instead." },
    ],
    requirements: { goal: "Somebody who opens Bird Atlas sees within five seconds which birds were seen near them.", metric: "Half of the first 50 visitors open at least one bird.", acceptance: [{ id: "R1", text: "The map opens at the visitor's place, or asks for one" }, { id: "R2", text: "Every dot opens the bird behind it" }, { id: "R3", text: "An area without birds says so and offers a wider one" }], excluded: ["Reporting a bird", "Accounts"] },
    hidden: [{ id: "H1", title: "A visitor without a location types a place", covers: ["R1"], steps: ["Refuse the location", "Type a town", "The map moves there"] }, { id: "H2", title: "A dot opens the right bird", covers: ["R2"], steps: ["Click a dot", "The name is the one from the list"] }, { id: "H3", title: "An empty area", covers: ["R3"], steps: ["Move the map to the sea", "The page says that there are no birds"] }],
    log: [
      { at: "2026-12-29T14:10:00Z", stage: "research", tone: "person", text: "You started the run" },
      { at: "2026-12-29T14:32:00Z", stage: "research", tone: "work", text: "The researcher compared four apps", cost: 0.31 },
      { at: "2026-12-29T14:49:00Z", stage: "research", tone: "person", text: "You chose the problem “I do not know what flies here”" },
      { at: "2026-12-29T15:06:00Z", stage: "define", tone: "work", text: "The analyst wrote the requirements and three hidden tests", cost: 0.24 },
      { at: "2026-12-29T15:20:00Z", stage: "define", tone: "person", text: "You approved the requirements" },
      { at: "2026-12-30T09:54:00Z", stage: "design", tone: "work", text: "The designer drew four screens and a prototype", cost: 0.62 },
      { at: "2026-12-30T09:55:00Z", stage: "design", tone: "hold", text: "Waits for your decision" },
    ],
  },
  {
    id: "run-1045", title: "Reminders for a note", request: "Remind people of a note at a time they choose.", product: "notes", flow: "feature", state: "waiting", stage: "learn", started: "2026-11-24T09:15:00Z",
    costs: { define: 0.19, design: 0.28, plan: 0.12, build: 0.88, learn: 0.07 }, pull: 51, merged: true, waited: 27, question: { kind: "result", version: "08ab7de4c155", since: "2026-12-30T07:00:00Z", title: "Did it help?", reason: "The four weeks are over. Fewer people use reminders than you hoped, but those who do come back more often." },
    result: { metric: "People who set a reminder", unit: "%", before: 0, goal: 15, now: 8, days: [0, 2, 3, 3, 5, 6, 6, 7, 7, 8, 8, 8], advice: "rework", why: "The button hides in a menu. 9 of 10 people who found it used it again. Make it easier to find, then look once more." },
    requirements: { goal: "People can be reminded of a note.", metric: "15% of the weekly visitors set a reminder within four weeks.", acceptance: [{ id: "R1", text: "A note can have one reminder with a day and a time" }, { id: "R2", text: "A reminder can be moved and removed" }], excluded: ["Reminders that repeat"] },
    log: [
      { at: "2026-11-24T09:15:00Z", stage: "define", tone: "person", text: "You started the run" },
      { at: "2026-11-24T09:40:00Z", stage: "design", tone: "person", text: "You approved the design" },
      { at: "2026-11-24T11:02:00Z", stage: "verify", tone: "effect", text: "Merged as pull request 51" },
      { at: "2026-12-02T09:00:00Z", stage: "release", tone: "pass", text: "Open for everyone, after a week with one in ten people" },
      { at: "2026-12-30T07:00:00Z", stage: "learn", tone: "hold", text: "The review date is here. Waits for your decision", cost: 0.07 },
    ],
  },
  {
    id: "run-1043", title: "A payment is sometimes taken twice", request: "Reported by the error tracker: two payments for one order, three times since midnight.", product: "shop", flow: "fault", state: "working", stage: "operate", started: "2026-12-30T11:09:00Z", costs: { operate: 0.17 }, outside: "The watcher repeats the fault in a test.",
    workers: [{ role: "Watcher", component: "payments", model: "claude-sonnet-5-6", budget: 1, spent: 0.17, calls: [{ name: "errors.read", summary: "Read three reports from the error tracker", status: "success", ms: 900, args: { service: "payments", since: "00:00" }, result: "3 reports, one cause" }, { name: "read_file", summary: "src/charge.ts", status: "success", ms: 210, args: { path: "src/charge.ts" }, result: "214 lines" }, { name: "run", summary: "A test that sends the same order twice", status: "running", args: { command: "npm test -- twice" } }] }],
    log: [
      { at: "2026-12-30T11:09:00Z", stage: "operate", tone: "fail", text: "The error tracker started this run" },
      { at: "2026-12-30T11:15:00Z", stage: "operate", tone: "work", text: "Likely cause: a second try after a slow answer", cost: 0.17 },
    ],
  },
];
