function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

/** Answers one request. */
export function handle(req, res) {
  const path = req.url.split("?")[0];
  // The software factory needs these two: does the product work, and which commit is running?
  if (path === "/health") return send(res, 200, { status: "ok" });
  if (path === "/version") return send(res, 200, { commit: process.env.COMMIT || "unknown" });
  return send(res, 404, { error: "Not found" });
}
