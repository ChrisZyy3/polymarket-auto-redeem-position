// Account-wide Data API gate shared by every wallet Durable Object.
// It serializes direct data-api.polymarket.com reads, persists a global
// Retry-After/backoff circuit, and prevents independent 429 retry storms.
import { DataApiRequestError, retryAfterMs } from "./data-client.mjs";

export const DATA_API_CIRCUIT_ID = "_system_data_api_circuit_v1";
export const DEFAULT_MIN_INTERVAL_MS = 2000;
export const MAX_GATE_WAIT_MS = 5000;
export const DEFAULT_BACKOFF_MS = 5 * 60 * 1000;
export const MAX_BACKOFF_MS = 60 * 60 * 1000;
export const MAX_SERVER_BLOCK_MS = 6 * 60 * 60 * 1000;
const LEASE_MS = 60 * 1000;
const DATA_API_HOST = "data-api.polymarket.com";
const finite = value => Number.isFinite(Number(value)) && Number(value) >= 0;
const bounded = (value, low, high) => Math.max(low, Math.min(high, value));
const jitter = (random, span) => Math.floor(bounded(Number(random()) || 0, 0, 0.99999) * span);
const minInterval = value => bounded(
  finite(value) && Number(value) > 0 ? Number(value) : DEFAULT_MIN_INTERVAL_MS,
  250, 10000
);
const endpointPath = value => {
  const raw = String(value || "");
  return /^\/(?:v2\/)?[a-z0-9-]{1,60}$/i.test(raw) ? raw : null;
};

function normalize(previous) {
  return {
    nextRequestAtMs: Math.max(0, Number(previous?.nextRequestAtMs) || 0),
    blockedUntilMs: Math.max(0, Number(previous?.blockedUntilMs) || 0),
    leaseUntilMs: Math.max(0, Number(previous?.leaseUntilMs) || 0),
    consecutive429: Math.max(0, Math.floor(Number(previous?.consecutive429) || 0)),
    last429AtMs: Math.max(0, Number(previous?.last429AtMs) || 0),
    lastSuccessAtMs: Math.max(0, Number(previous?.lastSuccessAtMs) || 0),
    lastAttemptAtMs: Math.max(0, Number(previous?.lastAttemptAtMs) || 0),
    lastEndpoint: endpointPath(previous?.lastEndpoint),
    lastStatus: finite(previous?.lastStatus) ? Number(previous.lastStatus) : null,
    lastRetryAfterMs: finite(previous?.lastRetryAfterMs) ? Number(previous.lastRetryAfterMs) : null
  };
}

export function dataApiCircuitGate(previous, nowMs = Date.now(), random = Math.random,
  intervalMs = DEFAULT_MIN_INTERVAL_MS, endpoint = null) {
  if (!Number.isFinite(Number(nowMs)) || Number(nowMs) <= 0)
    throw new Error("Invalid Data API circuit timestamp");
  const now = Number(nowMs);
  const state = normalize(previous);
  const nextAllowedAt = Math.max(state.blockedUntilMs, state.leaseUntilMs, state.nextRequestAtMs);
  if (now < state.blockedUntilMs)
    return {allowed:false, state, reason:"backoff", nextAllowedAt:state.blockedUntilMs};
  if (now < state.leaseUntilMs)
    return {allowed:false, state, reason:"in_flight", nextAllowedAt:state.leaseUntilMs};
  if (now < state.nextRequestAtMs)
    return {allowed:false, state, reason:"paced", nextAllowedAt:state.nextRequestAtMs};
  const next = {
    ...state,
    leaseUntilMs: now + LEASE_MS,
    lastAttemptAtMs: now,
    lastEndpoint: endpointPath(endpoint) || state.lastEndpoint
  };
  return {
    allowed:true,
    state:next,
    reason:state.consecutive429 > 0 ? "recovery_probe" : "healthy",
    nextAllowedAt:nextAllowedAt > now ? nextAllowedAt : null
  };
}

export function dataApiCircuitUpdate(previous, event, nowMs = Date.now(), {
  retryAfterMs: requested = null,
  random = Math.random,
  intervalMs = DEFAULT_MIN_INTERVAL_MS,
  endpoint = null,
  status = null
} = {}) {
  if (!Number.isFinite(Number(nowMs)) || Number(nowMs) <= 0)
    throw new Error("Invalid Data API circuit timestamp");
  if (!["429", "ok", "other"].includes(event))
    throw new Error("Unsupported Data API circuit event");
  const now = Number(nowMs), state = normalize(previous), gap = minInterval(intervalMs);
  const nextEndpoint = endpointPath(endpoint) || state.lastEndpoint;
  const nextStatus = finite(status) ? Number(status) : (event === "429" ? 429 : event === "ok" ? 200 : null);
  if (event === "ok") {
    return {...state, consecutive429:0, blockedUntilMs:0, leaseUntilMs:0,
      nextRequestAtMs:now + gap, lastSuccessAtMs:now, lastStatus:nextStatus,
      lastRetryAfterMs:null, lastEndpoint:nextEndpoint};
  }
  if (event === "other") {
    return {...state, leaseUntilMs:0, nextRequestAtMs:now + gap,
      lastStatus:nextStatus, lastEndpoint:nextEndpoint};
  }
  const consecutive429 = Math.min(20, state.consecutive429 + 1);
  const exponential = Math.min(MAX_BACKOFF_MS,
    DEFAULT_BACKOFF_MS * (2 ** Math.min(8, consecutive429 - 1)));
  const header = finite(requested) && Number(requested) > 0 ? Number(requested) : 0;
  const delay = Math.min(MAX_SERVER_BLOCK_MS,
    Math.max(exponential, header)) + jitter(random, 30000);
  const blockedUntilMs = now + delay;
  return {...state, consecutive429, blockedUntilMs, nextRequestAtMs:blockedUntilMs,
    leaseUntilMs:0, last429AtMs:now, lastStatus:nextStatus,
    lastRetryAfterMs:header || null, lastEndpoint:nextEndpoint};
}

async function circuitRequest(env, path, payload) {
  if (!env?.MONITOR || String(env.DATA_API_CIRCUIT_ENABLED ?? "false") !== "true")
    return null;
  try {
    const stub = env.MONITOR.get(env.MONITOR.idFromName(DATA_API_CIRCUIT_ID));
    const response = await stub.fetch("https://internal" + path, {
      method:"POST",
      headers:{"content-type":"application/json"},
      body:JSON.stringify(payload)
    });
    if (!response.ok) throw new Error("Data API circuit operation failed");
    return response.json();
  } catch {
    // A limiter outage must not turn a healthy monitor into a false data outage.
    console.warn("data_api_circuit_unavailable");
    return null;
  }
}

function enabled(env) {
  return String(env?.DATA_API_CIRCUIT_ENABLED ?? "false") === "true";
}
function configuredInterval(env) {
  return minInterval(env?.DATA_API_MIN_INTERVAL_MS);
}

export async function beforeDataApiQuery(env, nowMs = Date.now(), endpoint = null) {
  if (!enabled(env)) return {allowed:true, disabled:true, nextAllowedAt:null};
  return await circuitRequest(env, "/data-api-circuit-check", {
    now:nowMs, endpoint:endpointPath(endpoint), intervalMs:configuredInterval(env)
  }) || {allowed:true, bypassed:true, nextAllowedAt:null};
}

export async function afterDataApiQuery(env, nowMs = Date.now(), event = "other", retryAfter = null,
  endpoint = null, status = null) {
  if (!enabled(env)) return null;
  return await circuitRequest(env, "/data-api-circuit-report", {
    now:nowMs, event, retryAfterMs:retryAfter, endpoint:endpointPath(endpoint), status,
    intervalMs:configuredInterval(env)
  });
}

function requestUrl(input) {
  try {
    return new URL(typeof input === "string" ? input : input?.url || String(input));
  } catch {
    return null;
  }
}
export function isDataApiRequest(input) {
  return requestUrl(input)?.hostname === DATA_API_HOST;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Wrap the existing fetcher so every direct Data API request shares the same
// Durable Object gate. Gamma, CLOB, push and RPC requests pass through.
export function createDataApiFetcher(env, fetcher = fetch) {
  return async (input, init = {}) => {
    if (!enabled(env) || !isDataApiRequest(input)) return fetcher(input, init);
    const url = requestUrl(input), endpoint = url?.pathname || null;
    for (;;) {
      const gate = await beforeDataApiQuery(env, Date.now(), endpoint);
      if (gate?.allowed) break;
      const next = Number(gate?.nextAllowedAt);
      const wait = Number.isFinite(next) ? Math.max(0, next - Date.now()) : MAX_GATE_WAIT_MS + 1;
      if (wait > MAX_GATE_WAIT_MS) {
        throw new DataApiRequestError({
          status:429, endpoint, retryAfterMs:wait, kind:"rate_limit"
        });
      }
      await sleep(wait);
    }
    try {
      const response = await fetcher(input, init);
      const event = response?.status === 429 ? "429" : response?.ok ? "ok" : "other";
      await afterDataApiQuery(env, Date.now(), event,
        retryAfterMs(response?.headers), endpoint, response?.status ?? null);
      return response;
    } catch (error) {
      await afterDataApiQuery(env, Date.now(), "other", null, endpoint, null);
      throw error;
    }
  };
}
