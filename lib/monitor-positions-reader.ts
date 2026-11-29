import { timingSafeEqual } from "node:crypto";
import { PublicApiError, readPublicJson, type PublicRead } from "./public-api-reader";

type Reader = (url: URL) => Promise<PublicRead<unknown>>;
type Config = { token?: string; wallets?: string };
const address = /^0x[0-9a-f]{40}$/;
const tokenPattern = /^[0-9a-f]{64}$/;
const headers = { "cache-control": "no-store, max-age=0", "x-position-reader": "vercel-v1" };
const fail = (status: number, code: string, retryAfterMs?: number | null) =>
  Response.json({ code }, { status, headers: { ...headers,
    ...(retryAfterMs != null && Number.isFinite(retryAfterMs) ? { "retry-after": String(Math.max(0, Math.ceil(retryAfterMs / 1000))) } : {}) } });

/** Fixed, authenticated public-data read. No arbitrary URL, API writes, upstream
 * credentials, stale cache, or cross-provider fallback. Never log wallet data. */
export function createMonitorPositionsHandler(config: Config, read: Reader = url => readPublicJson("positions", url, { timeoutMs: 12000 })) {
  return async (request: Request): Promise<Response> => {
    const token = config.token ?? "";
    const wallets = new Set((config.wallets ?? "").split(",").map(s => s.trim().toLowerCase()).filter(s => address.test(s)));
    if (!tokenPattern.test(token) || wallets.size === 0) return fail(503, "reader_unconfigured");
    const match = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get("authorization") ?? "");
    if (!match || !timingSafeEqual(Buffer.from(match[1], "hex"), Buffer.from(token, "hex"))) return fail(401, "unauthorized");
    if (request.method !== "POST") return fail(405, "method_not_allowed");
    let input: unknown;
    try {
      if (Number(request.headers.get("content-length") ?? 0) > 8192) return fail(413, "body_too_large");
      const body = await request.text();
      if (body.length > 8192) return fail(413, "body_too_large");
      input = JSON.parse(body);
    } catch { return fail(400, "invalid_body"); }
    if (!input || typeof input !== "object" || Array.isArray(input)) return fail(400, "invalid_body");
    const body = input as Record<string, unknown>;
    if (Object.keys(body).some(key => key !== "user" && key !== "cursor")) return fail(400, "invalid_params");
    const user = typeof body.user === "string" ? body.user.toLowerCase() : "";
    if (!wallets.has(user)) return fail(403, "wallet_not_allowed");
    if (body.cursor !== undefined && (typeof body.cursor !== "string" || !body.cursor || body.cursor.length > 4096)) return fail(400, "invalid_cursor");
    const url = new URL("https://data-api.polymarket.com/v2/positions");
    url.search = new URLSearchParams({ user, status: "OPEN", filter_type: "TOKENS", filter_amount: "0", limit: "500" }).toString();
    if (typeof body.cursor === "string") url.searchParams.set("cursor", body.cursor);
    try {
      const result = await read(url);
      const data = result.data as {data?: unknown;pagination?: {has_more?: unknown;next_cursor?: unknown}} | null;
      const age = Date.now() - Date.parse(result.observedAt);
      if (result.source !== "network" || !Number.isFinite(age) || age < -5000 || age > 60000 ||
          !data || !Array.isArray(data.data) || data.data.length > 500 ||
          !data.pagination || typeof data.pagination !== "object" ||
          (data.pagination.has_more === true && (typeof data.pagination.next_cursor !== "string" || !data.pagination.next_cursor))) {
        return fail(502, "invalid_upstream");
      }
      return Response.json(data, { headers: { ...headers, "x-position-observed-at": result.observedAt } });
    } catch (error) {
      if (error instanceof PublicApiError) return fail(error.status === 429 ? 429 : 503, error.kind, error.retryAfterMs);
      return fail(503, "reader_unavailable");
    }
  };
}
