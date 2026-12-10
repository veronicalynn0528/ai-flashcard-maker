// The /api router: every route the plan's backend contract declares, with its
// auth requirement and rate limit in one table, plus the hourly cleanup the
// cron trigger runs.

import { fail, json, nowIso, rateLimit, sessionUser, HttpError } from "./util.mjs";
import { authConfig, authStart, authCallback, authMe, authLogout } from "./auth.mjs";
import { contact } from "./contact.mjs";
import { eventsRecord } from "./events.mjs";
import { deckList, deckCreate, deckUpdate, deckDelete } from "./decks.mjs";
import { payCheckoutGet, payCheckoutPost, payPortalGet, payPortalPost, payStatus, payPlan, payWebhook, payReturn } from "./pay.mjs";
import { cloudGeneration, accountOverview } from "./cloud.mjs";

const routes = new Map();

function route(method, path, opts, handler) {
  routes.set(`${method} ${path}`, { opts, handler });
}

route("GET", "/api/auth/config", { probeSafe: true, limit: [30, 60_000] }, authConfig);
route("GET", "/api/auth/google/start", { limit: [10, 60_000] }, authStart);
route("GET", "/api/auth/google/callback", { limit: [10, 60_000] }, authCallback);
route("GET", "/api/auth/me", { limit: [60, 60_000] }, authMe);
route("POST", "/api/auth/logout", { limit: [30, 60_000] }, authLogout);
route("POST", "/api/cloud/generations", { auth: true, limit: [10, 60_000] }, cloudGeneration);
route("GET", "/api/account", { auth: true, limit: [60, 60_000] }, accountOverview);
route("GET", "/api/pay/plan", { userOptional: true, probeSafe: true, limit: [30, 60_000] }, payPlan);
route("GET", "/api/pay/status", { userOptional: true, probeSafe: true, limit: [30, 60_000] }, payStatus);
route("POST", "/api/pay/checkout", { auth: true, limit: [10, 60_000] }, payCheckoutPost);
route("GET", "/api/pay/checkout", { auth: true, limit: [10, 60_000] }, payCheckoutGet);
route("GET", "/api/pay/return", { userOptional: true, limit: [30, 60_000] }, payReturn);
route("POST", "/api/pay/portal", { auth: true, limit: [10, 60_000] }, payPortalPost);
route("GET", "/api/pay/portal", { auth: true, limit: [10, 60_000] }, payPortalGet);
route("POST", "/api/pay/webhook", { limit: [120, 60_000] }, payWebhook);
route("GET", "/api/decks", { auth: true, limit: [60, 60_000] }, deckList);
route("POST", "/api/decks", { auth: true, limit: [30, 60_000] }, deckCreate);
route("PATCH", "/api/decks/:id", { auth: true, limit: [60, 60_000] }, deckUpdate);
route("DELETE", "/api/decks/:id", { auth: true, limit: [30, 60_000] }, deckDelete);
route("POST", "/api/_site/contact", { probeSafe: true, limit: [5, 60 * 60_000] }, contact);
route("POST", "/api/_site/events", { probeSafe: true, limit: [120, 60_000] }, eventsRecord);

function matchRoute(method, pathname) {
  const exact = routes.get(`${method} ${pathname}`);
  if (exact) return { ...exact, params: {} };
  const actual = pathname.split("/").filter(Boolean);
  for (const [key, entry] of routes) {
    const [routeMethod, routePath] = key.split(" ");
    if (routeMethod !== method) continue;
    const pattern = routePath.split("/").filter(Boolean);
    if (pattern.length !== actual.length || !pattern.some((segment) => segment.startsWith(":"))) continue;
    const params = {};
    const ok = pattern.every((segment, i) => {
      if (segment.startsWith(":")) { params[segment.slice(1)] = decodeURIComponent(actual[i]); return true; }
      return segment === actual[i];
    });
    if (ok) return { ...entry, params };
  }
  return null;
}

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const match = matchRoute(request.method, url.pathname);
  if (!match) return fail(404, "not_found");
  try {
    if (match.opts.limit) rateLimit(request, url.pathname, match.opts.limit[0], match.opts.limit[1]);
    let user = null;
    if (match.opts.auth || match.opts.userOptional) {
      user = await sessionUser(env, request);
      if (match.opts.auth && !user) return fail(401, "unauthenticated");
    }
    return await match.handler(request, env, { user, ctx, params: match.params });
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.code, error.detail);
    console.error(`api-error ${request.method} ${url.pathname}: ${error?.message ?? error}`);
    return fail(500, "internal_error");
  }
}

// The hourly cron: drop cloud sources and results past their 7 days, event
// rows past their 90 days, expired sessions, and reservations abandoned
// mid-call (they never counted).
export async function runCleanup(env) {
  if (!env.DB) return;
  const now = nowIso();
  const eventsCutoff = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM cloud_generations WHERE expires_at <= ?").bind(now),
    env.DB.prepare("DELETE FROM shipsite_events WHERE occurred_at <= ?").bind(eventsCutoff),
    env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.DB.prepare("UPDATE metered_usage SET status = 'released' WHERE status = 'reserved' AND created_at <= ?").bind(new Date(Date.now() - 10 * 60 * 1000).toISOString()),
  ]);
}
