/** Everything put into a page is escaped, unless it was made by html`` itself. Agents and strangers write most of the text shown here. */
export class Raw { text: string; constructor(text: string) { this.text = text; } }
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const put = (v: unknown): string => (v instanceof Raw ? v.text : Array.isArray(v) ? v.map(put).join("") : v === null || v === undefined || v === false ? "" : escape(String(v)));
export const html = (parts: TemplateStringsArray, ...values: unknown[]): Raw => new Raw(parts.reduce((all, p, i) => all + p + (i < values.length ? put(values[i]) : ""), ""));
