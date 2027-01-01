import { randomUUID } from "node:crypto";
import type { Channel, Message } from "./messages.ts";

/** Names of the two entries in the vault. The channel is no secret, but this way both are set in the same place. */
export const SLACK_TOKEN = "SLACK_BOT_TOKEN", SLACK_CHANNEL = "SLACK_CHANNEL";
const EVENT = "factory_message";
const HINTS: Record<string, string> = {
  invalid_auth: `${SLACK_TOKEN} is not accepted`, not_authed: `${SLACK_TOKEN} is not accepted`, token_revoked: `${SLACK_TOKEN} was revoked`, account_inactive: `${SLACK_TOKEN} was revoked`,
  channel_not_found: `there is no channel with the ID in ${SLACK_CHANNEL}, or the app was not added to it`, not_in_channel: `the app was not added to the channel in ${SLACK_CHANNEL}`,
  is_archived: `the channel in ${SLACK_CHANNEL} is archived`, missing_scope: "the app needs the permissions chat:write, and groups:history (private channel) or channels:history (public one)",
};
/** Slack reads these three as markup. After this no title can make a link or call everybody. */
export const plain = (t: string) => t.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
/** Bold would end early at a star of its own, and a line break would start a new line. */
const bold = (t: string) => `*${plain(t).replaceAll("*", "∗").replace(/\s+/g, " ")}*`;
const address = (u: string) => new URL(u).href.replaceAll("|", "%7C").replaceAll("&", "&amp;");
export function slackText(m: Message): string {
  const links = [m.link && `<${address(m.link)}|${m.open ?? (m.head === "Waits for you" ? "Read it and answer" : "Open the run")}>`, m.pull && `<${address(m.pull)}|Pull request>`].filter(Boolean).join("  ·  ");
  return [`${m.head}: ${bold(m.title)}`, plain(m.text), links].filter(Boolean).join("\n");
}

/** Slack, through an app of your own that can only write in the channels it was added to. Nothing in Slack can reach the factory. */
export class Slack implements Channel {
  private token: string; private channel: string; private url: string;
  constructor(token: string, channel: string, url = process.env.FACTORY_SLACK_URL ?? "https://slack.com/api") {
    if (!/^xoxb-/.test(token)) throw new Error(`${SLACK_TOKEN} must be the bot token of the app. It starts with xoxb-`);
    if (!/^[CG][A-Z0-9]{5,}$/.test(channel)) throw new Error(`${SLACK_CHANNEL} must be the ID of a channel, such as C0123ABCDEF. It is at the bottom of the channel's details in Slack`);
    this.token = token; this.channel = channel; this.url = url;
  }
  private async call(method: string, body: Record<string, string>): Promise<any> {
    const r = await fetch(`${this.url}/${method}`, { method: "POST", headers: { authorization: `Bearer ${this.token}` }, body: new URLSearchParams(body), signal: AbortSignal.timeout(15_000) }).catch((e) => { throw new Error(`Slack does not answer: ${e.cause?.message ?? e.message}`); });
    const json: any = await r.json().catch(() => null);
    if (!json?.ok) { const code = String(json?.error ?? (r.status === 429 ? "ratelimited" : r.status)); throw new Error(`Slack refused ${method}: ${HINTS[code] ?? code}`); }
    return json;
  }
  async lookup(key: string, since: Date): Promise<string | null> {
    // A minute earlier, because the clocks of the database and of Slack differ.
    const oldest = String(Math.floor(since.getTime() / 1000) - 60);
    for (let cursor = ""; ; ) {
      const r = await this.call("conversations.history", { channel: this.channel, oldest, limit: "200", include_all_metadata: "true", ...(cursor ? { cursor } : {}) });
      const found = (r.messages ?? []).find((m: any) => m.metadata?.event_type === EVENT && m.metadata.event_payload?.key === key);
      if (found) return found.ts;
      cursor = r.response_metadata?.next_cursor ?? "";
      if (!cursor) { if (r.has_more) throw new Error("Slack did not show every message, so it is not known if this one was sent"); return null; }
    }
  }
  async send(key: string, m: Message): Promise<string> {
    return (await this.call("chat.postMessage", { channel: this.channel, text: slackText(m), unfurl_links: "false", unfurl_media: "false", metadata: JSON.stringify({ event_type: EVENT, event_payload: { key } }) })).ts;
  }
  /** Reads the channel, which needs the right token, channel and permission. Sends nothing. */
  check = async () => { await this.call("conversations.history", { channel: this.channel, limit: "1" }); };
  /** Sends one message and looks for it, because not sending twice depends on finding it. */
  async test(page: string | null) {
    const key = `test/${randomUUID()}`, since = new Date();
    await this.send(key, { head: "Test", title: "The factory can write here", text: "You get a message when a run waits for you, fails or finishes.", link: page, pull: null });
    for (let n = 0; n < 5; n++) { if (await this.lookup(key, since)) return; await new Promise((r) => setTimeout(r, 1000)); }
    throw new Error("The message was sent, but the factory cannot find it again. After a restart it could send a message twice");
  }
}
/** Null when messages are not set up. Half a setup is an error, or nobody would notice that nothing arrives. */
export function slackOf(secrets: Record<string, string>): Slack | null {
  const token = secrets[SLACK_TOKEN], channel = secrets[SLACK_CHANNEL];
  if (!token && !channel) return null;
  if (!token || !channel) throw new Error(`${token ? SLACK_CHANNEL : SLACK_TOKEN} has no value, so no messages are sent`);
  return new Slack(token, channel);
}
