import type { Faulted } from "./types.ts";

/** Made up, for the preview. */
export const MADE_FAULTS: Faulted = {
  products: [{ product: "shop", starts: "person", askAt: 5, read: "2026-12-30T09:38:00Z", trouble: null, health: true }, { product: "notes", starts: "factory", askAt: 5, read: null, trouble: "Sentry does not accept NOTES_SENTRY_TOKEN", health: false }],
  faults: [
    { id: "f1", product: "shop", source: "sentry", state: "open", title: "TypeError in src/cart/total.ts, totalOf", message: "Cannot read properties of undefined (reading 'price')", events: 148, users: 37, first: "2026-12-29T19:05:00Z", last: "2026-12-30T09:31:00Z", tries: 0, request: "GET /cart", release: "shop@4c1f0aa", code: { at: "src/cart/total.ts:12", line: 12, lines: [[10, "export function totalOf(cart: Cart) {"], [11, "  const first = cart.lines[0];"], [12, "  return cart.lines.reduce((n, l) => n + l.count * l.price, -first.price);"], [13, "}"]] }, href: "https://sentry.io/" },
    { id: "f2", product: "shop", source: "sentry", state: "merged", title: "KeyError in app/refunds.py, refund", message: "'shipping'", events: 12, users: 9, first: "2026-12-22T08:00:00Z", last: "2026-12-27T14:20:00Z", tries: 1 },
    { id: "f3", product: "notes", source: "sentry", state: "fixed", title: "RangeError in src/export.ts, toCsv", message: "Invalid time value", events: 4, users: 3, first: "2026-12-19T10:00:00Z", last: "2026-12-20T10:00:00Z", tries: 1 },
  ],
};
