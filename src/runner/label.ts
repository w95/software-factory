import { createHash } from "node:crypto";

/** The second round of a review, under a name of its own. */
export const restOf = (review: string) => `${review}/rest`;
/** The name of an attempt outside of the log: its sandbox and its key at the gateway have it. Made from "RUN/KEY" of the log. */
export const labelOf = (key: string) => `a-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
