// Google sign-in and sessions. Everything runs against the site's own D1
// (`DB`): users upserted by Google subject, sessions stored as the SHA-256 of
// the cookie token. Without GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET every
// route answers its not-connected state instead of pretending sign-in works.

import {
  fail, json, nowIso, randomHex, sha256Hex, hmacSign, hmacVerifyHex,
  redirectTo, sessionCookie, clearSessionCookie, sessionUser, wantsHtml, HttpError,
} from "./util.mjs";

export function signInReady(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

// Browsers land back on the page with the reason in the query string;
// scripted callers (no text/html in Accept) get the JSON error.
function notConfigured(request, origin) {
  if (wantsHtml(request)) return redirectTo(`${origin}/?sign_in=google_auth_not_configured`);
  return fail(409, "google_auth_not_configured");
}

function oauthError(request, origin, code, status) {
  if (wantsHtml(request)) return redirectTo(`${origin}/?sign_in=${code}`);
  return fail(status, code);
}

export function authConfig(request, env) {
  return json({ sign_in_ready: signInReady(env) });
}

export async function authStart(request, env) {
  const origin = new URL(request.url).origin;
  if (!signInReady(env)) return notConfigured(request, origin);
  // Fresh state per request: timestamp, origin and a nonce, HMAC-signed with
  // the client secret. Valid for 10 minutes on the same origin only.
  const state = `${Date.now()}.${origin}.${randomHex(12)}`;
  const signature = await hmacSign(env.GOOGLE_CLIENT_SECRET, state);
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", `${origin}/api/auth/google/callback`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email");
  authUrl.searchParams.set("state", `${state}.${signature}`);
  authUrl.searchParams.set("prompt", "select_account");
  return redirectTo(authUrl.toString());
}

export async function authCallback(request, env) {
  const url = new URL(request.url);
  const origin = url.origin;
  if (!signInReady(env)) return notConfigured(request, origin);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  const parts = state.split(".");
  if (!code || parts.length !== 4) return oauthError(request, origin, "invalid_oauth_state", 400);
  const [issuedAt, stateOrigin, nonce] = parts;
  const signature = parts[3];
  const validSignature = await hmacVerifyHex(env.GOOGLE_CLIENT_SECRET, `${issuedAt}.${stateOrigin}.${nonce}`, signature);
  const age = Date.now() - Number(issuedAt);
  if (!validSignature || stateOrigin !== origin || Number.isNaN(age) || age > 10 * 60 * 1000) {
    return oauthError(request, origin, "invalid_oauth_state", 400);
  }

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenResponse.ok) return fail(502, "google_auth_failed");
  const tokens = await tokenResponse.json();
  const infoResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!infoResponse.ok) return fail(502, "google_auth_failed");
  const info = await infoResponse.json();
  if (!info?.sub) return fail(502, "google_auth_failed");

  const existing = await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?").bind(info.sub).first();
  let userId = existing?.id;
  if (userId) {
    await env.DB.prepare("UPDATE users SET email = ? WHERE id = ?").bind(info.email ?? "", userId).run();
  } else {
    userId = `usr_${randomHex(8)}`;
    await env.DB.prepare("INSERT INTO users (id, google_sub, email, created_at) VALUES (?, ?, ?, ?)")
      .bind(userId, info.sub, info.email ?? "", nowIso())
      .run();
  }

  const token = randomHex(32);
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare("INSERT INTO sessions (id_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256Hex(token), userId, expiresAt, nowIso())
    .run();

  const answer = wantsHtml(request)
    ? redirectTo(`${origin}/?signed_in=google`)
    : json({ ok: true, user: { id: userId, email: info.email ?? "" } });
  answer.headers.append("Set-Cookie", sessionCookie(token));
  return answer;
}

export async function authMe(request, env) {
  const session = await sessionUser(env, request);
  if (!session) return json({ authenticated: false, user: null });
  return json({ authenticated: true, user: { id: session.userId, email: session.email } });
}

export async function authLogout(request, env) {
  const session = await sessionUser(env, request);
  if (!session) return fail(401, "unauthenticated");
  await env.DB.prepare("DELETE FROM sessions WHERE id_hash = ?").bind(session.sessionId).run();
  const answer = json({ ok: true });
  answer.headers.append("Set-Cookie", clearSessionCookie());
  return answer;
}
