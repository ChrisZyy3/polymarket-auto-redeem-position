// One-shot read-only diagnostic: same wallet and position query as production.
// No credentials, no retry, no proxy, no body or holdings in logs.
const query = new URL("https://data-api.polymarket.com/v2/positions");
query.search = new URLSearchParams({
  user: "0x9f7eb5bc88342f01d18754be0439fad79ec282ce",
  status: "OPEN", filter_type: "TOKENS", filter_amount: "0", limit: "500",
}).toString();
const started = Date.now();
const result = { platform: "github-actions", wallet: "PigsWallet", observedAt: new Date(started).toISOString(), limit: 500 };
const safe = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value) ? value : null;
try {
  const response = await fetch(query, { headers: { accept: "application/json", "user-agent": "PolyYield/2.9 (public market data)" }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000) });
  Object.assign(result, { status: response.status, elapsedMs: Date.now() - started, contentType: response.headers.get("content-type")?.split(";")[0] ?? null, retryAfter: response.headers.get("retry-after"), cfRay: safe(response.headers.get("cf-ray")), traceId: safe(response.headers.get("x-trace-id")) });
  if (result.contentType?.includes("json")) {
    const data = await response.json();
    result.validEnvelope = Array.isArray(data?.data) && data?.pagination !== null && typeof data?.pagination === "object";
    if (result.validEnvelope) { result.rows = data.data.length; result.hasMore = Boolean(data.pagination.has_more); }
    else { result.errorCode = safe(data?.code); }
  } else {
    result.validEnvelope = false;
    await response.body?.cancel();
  }
} catch (error) { result.error = error?.name ?? "Error"; }
console.log("POSITION_PROBE " + JSON.stringify(result));
if (result.status !== 200 || result.validEnvelope !== true || result.hasMore) process.exitCode = 1;
