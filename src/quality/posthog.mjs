import { FactoryError, isDate, isNumber } from "./util.mjs";

/** Dates are the only values ever placed in a query, and they are checked first. */
export function fillQuery(query, dates) {
  return query.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name) => {
    if (!Object.hasOwn(dates, name)) throw new FactoryError(`Unknown value {{${name}}} in a query`);
    if (!isDate(dates[name])) throw new FactoryError(`${name} is not a date`);
    return `'${dates[name]}'`;
  });
}

/** Runs one HogQL query that returns a single row: value, then sample size. */
export function posthogClient({ host, projectId, apiKey, fetchImpl = fetch }) {
  if (!apiKey) throw new FactoryError("POSTHOG_API_KEY is not set");
  const url = `${host.replace(/\/$/, "")}/api/projects/${encodeURIComponent(projectId)}/query/`;
  return async (query, name) => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ query: { kind: "HogQLQuery", query }, name }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`PostHog answered ${response.status} for "${name}"`);
    const { results } = await response.json();
    if (!Array.isArray(results) || results.length !== 1 || !Array.isArray(results[0])) throw new FactoryError(`"${name}" must return exactly one row`);
    const [value, sample] = results[0].map((v) => (v === null ? null : Number(v)));
    return { value: isNumber(value) ? value : null, sample: isNumber(sample) ? sample : null };
  };
}
