import type { Chat } from "./types.ts";

export const CHATS: Chat[] = [
  { id: "chat-9", title: "Share a note by link", product: "notes", at: "2026-12-30T11:11:00Z", messages: [
    { from: "me", text: "People paste screenshots of their notes. Let them share a note by link." },
    { from: "factory", text: "I wrote the requirements. Please read who may open a link and how long it works.", parts: [{ kind: "run", run: "run-1049" }] },
  ] },
  { id: "chat-5", title: "Export notes as CSV", product: "notes", at: "2026-12-30T10:48:00Z", messages: [
    { from: "me", text: "Let people download all their notes as a CSV file." },
    { from: "factory", text: "That is a small change. I start with the requirements and ask you before anything is built.", parts: [{ kind: "offer", request: "Let people download all their notes as a CSV file.", product: "notes", flow: "change", run: "run-1042" }] },
    { from: "me", text: "How is it going?" },
    { from: "factory", text: "It is built and checked. One rare case is worth a look before you approve: a title that starts with an equals sign can act as a formula in a spreadsheet.", parts: [{ kind: "run", run: "run-1042" }] },
  ] },
  { id: "chat-10", title: "Refund part of an order", product: "shop", at: "2026-12-30T09:50:00Z", messages: [
    { from: "me", text: "Support should be able to refund part of an order." },
    { from: "factory", text: "It touches orders and payments, so two agents work on it. I ask you when the change is ready.", parts: [{ kind: "run", run: "run-1046" }] },
  ] },
  { id: "chat-6", title: "Why people leave the basket", product: "shop", at: "2026-12-30T08:31:00Z", messages: [
    { from: "me", text: "Many people fill a basket and leave. Find out why, and what we should fix first." },
    { from: "factory", text: "I read the support messages, the issues and the usage numbers of December. Three problems explain most of it, and the late shipping cost is the largest. Choose one, and I write the requirements for it.", parts: [
      { kind: "read", calls: [{ name: "support.search", summary: "23 messages about the basket", ms: 1400 }, { name: "issues.list", summary: "6 open issues", ms: 800 }, { name: "usage.query", summary: "5,630 left baskets in December", ms: 2300 }] }, { kind: "run", run: "run-1051" }] },
  ] },
  { id: "chat-4", title: "What December has cost", at: "2026-12-29T16:20:00Z", messages: [
    { from: "me", text: "What did we spend in December, and was it worth it?" },
    { from: "factory", text: "You are well inside the limit. Most of the money went into building, and the shop costs more for each change because one change touches several services.", parts: [{ kind: "money" }, { kind: "link", to: "metrics/results", title: "Was it worth it?", text: "Which features reached their goal, and what each one cost" }] },
  ] },
  { id: "chat-3", title: "A map of birds", product: "atlas", at: "2026-12-29T14:10:00Z", messages: [
    { from: "me", text: "I want to build a new product: a map of the birds that people see. Start with the thinnest version that works." },
    { from: "factory", text: "I made the project Bird Atlas and began with four similar apps. The first version is one map with the birds near you. Reporting a bird comes second, because your goal depends on it.", parts: [{ kind: "run", run: "run-1048" }, { kind: "link", to: "projects/atlas", title: "Bird Atlas", text: "Goal, roadmap and budget of the new project" }] },
  ] },
  { id: "chat-8", title: "Is the order history fast enough?", product: "shop", at: "2026-12-23T15:00:00Z", messages: [
    { from: "me", text: "Is the order history fast enough now?" },
    { from: "factory", text: "Yes. It opens in 0.6 seconds. Before the change it took 3.1 seconds.", parts: [{ kind: "run", run: "run-1039" }] },
  ] },
  { id: "chat-7", title: "Which notes do people pin?", product: "notes", at: "2026-12-23T10:12:00Z", messages: [
    { from: "me", text: "Do people use the pin?" },
    { from: "factory", text: "One person in three uses it, mostly for shopping lists.", parts: [{ kind: "run", run: "run-1038" }] },
  ] },
  { id: "chat-2", title: "Skip design for small things", at: "2026-12-22T09:05:00Z", messages: [
    { from: "me", text: "Small changes should not wait for a design." },
    { from: "factory", text: "The flow “Small change” has no design stage now. Runs that had already started kept their old flow.", parts: [{ kind: "link", to: "flows/change", title: "Small change", text: "Five stages, about $1.54 and 95 minutes" }] },
  ] },
];
