// Shared helpers for the site's /api routes. JSON answers carry no-store, so
// no browser or cache ever serves one account's data to another.

export const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function fail(status, code, detail) {
  return json(detail === undefined ? { error: code } : { error: code, detail }, status);
}

export function nowIso() {
  return new Date().toISOString();
}

export function randomHex(bytes) {
  const raw = new Uint8Array(bytes);
  crypto.getRandomValues(raw);
  return [...raw].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacKey(secret) {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function hmacSign(secret, message) {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function hmacVerifyHex(secret, message, signatureHex) {
  const expected = await hmacSign(secret, message);
  // Constant-time-ish compare (equal length, difference folded).
  if (expected.length !== signatureHex.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signatureHex.charCodeAt(i);
  return diff === 0;
}

export async function readJsonBody(request, maxBytes = 400_000) {
  const raw = await request.text();
  if (raw.length > maxBytes) throw new HttpError(413, "payload_too_large");
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    throw new HttpError(400, "invalid_json");
  }
}

export class HttpError extends Error {
  constructor(status, code, detail) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

// The in-memory limiter the routes share ("the existing Worker limiter"): a
// fixed window per visitor key, honest about being per-isolate. The QA visit
// header identifies a scripted visit when present, so one shared office IP
// cannot be locked out by another visitor's requests.
export function visitorKeyFor(request) {
  return request.headers.get("x-shipsite-qa-visit") || request.headers.get("cf-connecting-ip") || "unknown";
}

const limitBuckets = new Map();

export function rateLimit(request, name, limit, windowMs) {
  const key = `${name}:${visitorKeyFor(request)}`;
  const now = Date.now();
  const bucket = limitBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    limitBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return;
  }
  bucket.count += 1;
  if (bucket.count > limit) throw new HttpError(429, "rate_limited");
}

// Session cookie: the token lives only in the cookie; D1 stores its SHA-256.
export const SESSION_COOKIE = "fmk_session";
const SESSION_DAYS = 30;

export function sessionCookie(token) {
  const maxAge = SESSION_DAYS * 24 * 60 * 60;
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

export function cookieValue(request, name) {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq) === name) return part.slice(eq + 1) || null;
  }
  return null;
}

// Sessions and user lookup. Returns null when absent or expired.
export async function sessionUser(env, request) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token || !env.DB) return null;
  const idHash = await sha256Hex(token);
  const row = await env.DB
    .prepare("SELECT s.id_hash, s.expires_at, u.id AS user_id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?")
    .bind(idHash)
    .first();
  if (!row) return null;
  if (row.expires_at <= nowIso()) return null;
  return { userId: row.user_id, email: row.email, sessionId: row.id_hash };
}

export function wantsHtml(request) {
  const accept = request.headers.get("Accept") ?? "";
  return accept.includes("text/html");
}

// Redirect helper for browser navigation answers (302 with the target kept
// relative to the request origin).
export function redirectTo(url, headers = {}) {
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", ...headers } });
}

export function isValidEmail(value) {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
