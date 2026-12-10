// Payments in the site's own Worker on the owner's Stripe account. The three
// plans come from the pricing contract: pro_monthly $5/mo, pro_annual $50/yr
// (both 380 cloud generations per allowance month), pack $2.99 once (95
// credits that never expire). Prices are looked up from Stripe by the
// shipsite_project_id + shipsite_tier_id metadata, never guessed or stored in
// code. Preview charges test keys, production live keys — chosen by the
// environment the Worker runs in, never by which key happens to be present.

import {
  fail, json, nowIso, randomHex, redirectTo, rateLimit, readJsonBody, sessionUser, wantsHtml, HttpError, hmacVerifyHex, hmacSign,
} from "./util.mjs";
import { recordPayEvent } from "./events.mjs";

export const PRODUCTS = {
  pro_monthly: { tier: "pro", mode: "subscription", monthly_allowance: 380 },
  pro_annual: { tier: "pro-annual", mode: "subscription", monthly_allowance: 380 },
  pack: { tier: "pack", mode: "payment", credits: 95 },
};

export function stripeEnv(env) {
  const preview = env.SHIPSITE_ENVIRONMENT === "preview";
  const key = preview ? (env.PAYMENT_TEST_SECRET_KEY || env.STRIPE_TEST_SECRET_KEY) : (env.PAYMENT_SECRET_KEY || env.STRIPE_SECRET_KEY);
  const webhook = preview ? (env.PAYMENT_TEST_WEBHOOK_SECRET || env.STRIPE_TEST_WEBHOOK_SECRET) : (env.PAYMENT_WEBHOOK_SECRET || env.STRIPE_WEBHOOK_SECRET);
  const mode = key ? (/^s[ck]_live_|^rk_live_/.test(String(key)) ? "live" : "test") : (preview ? "test" : "live");
  return { preview, key: key || null, webhook: webhook || null, mode };
}

const priceCache = new Map();

async function stripeRequest(env, path, { method = "GET", body, idempotencyKey } = {}) {
  const { key } = stripeEnv(env);
  if (!key) throw new HttpError(503, "stripe_not_connected");
  const headers = { Authorization: `Bearer ${key}` };
  if (body) headers["Content-Type"] = "application/x-www-form-urlencoded";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await fetch(`https://api.stripe.com/v1/${path}`, { method, headers, body: body ? body.toString() : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, "provider_failed", String(data?.error?.code ?? res.status));
  return data;
}

async function findPrice(env, product) {
  const cached = priceCache.get(product);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.priceId;
  const query = `active:'true' AND metadata['shipsite_tier_id']:'${product}' AND metadata['shipsite_project_id']:'${env.SHIPSITE_PROJECT_ID ?? ""}'`;
  const data = await stripeRequest(env, `prices/search?query=${encodeURIComponent(query)}&limit=5`);
  const prices = (data.data ?? []).sort((a, b) => (b.created ?? 0) - (a.created ?? 0));
  if (!prices.length) throw new HttpError(503, "stripe_not_connected");
  priceCache.set(product, { priceId: prices[0].id, at: Date.now() });
  return prices[0].id;
}

function funnelParam(url, name) {
  const raw = url.searchParams.get(name) ?? "";
  return /^[A-Za-z0-9_.:-]{1,80}$/.test(raw) ? raw : undefined;
}

function keptPage(url) {
  const page = url.searchParams.get("page") ?? "/pricing/";
  return page.startsWith("/") ? page : "/pricing/";
}

async function createCheckout(request, env, user, product) {
  const url = new URL(request.url);
  const spec = PRODUCTS[product];
  if (!spec) return fail(400, "invalid_product");
  const origin = url.origin;
  const priceId = await findPrice(env, product);
  const form = new URLSearchParams();
  form.set("mode", spec.mode);
  form.set("client_reference_id", user.userId);
  form.set("customer_email", user.email);
  form.set("success_url", `${origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", `${origin}${keptPage(url)}?checkout=canceled&plan=${product}`);
  form.set("line_items[0][price]", priceId);
  form.set("line_items[0][quantity]", "1");
  form.set("metadata[shipsite_project_id]", env.SHIPSITE_PROJECT_ID ?? "");
  form.set("metadata[shipsite_tier_id]", product);
  form.set("metadata[shipsite_user_id]", user.userId);
  for (const name of ["sfr", "offer", "variant", "moment"]) {
    const value = funnelParam(url, name);
    if (value !== undefined) form.set(`metadata[shipsite_${name}]`, value);
  }
  const session = await stripeRequest(env, "checkout/sessions", {
    method: "POST",
    body: form,
    idempotencyKey: request.headers.get("Idempotency-Key") ?? undefined,
  });
  if (!session.url) throw new HttpError(502, "provider_failed");
  if (wantsHtml(request)) return redirectTo(session.url);
  // checkout_started: the provider's checkout actually exists — never on page
  // load, and never for a checkout that failed to open (owner-accounts.md).
  const props = { plan: product, landing: keptPage(url), ref: capture(url, "sfr") };
  for (const name of ["offer", "variant", "moment"]) {
    const value = funnelParam(url, name);
    if (value !== undefined) props[name] = value;
  }
  if (request.headers.get("x-shipsite-probe")) props.probe = 1;
  await recordPayEvent(env, "checkout_started", props);
  return json({ checkout_url: session.url });
}

export async function payCheckoutPost(request, env, { user }) {
  rateLimit(request, "checkout", 10, 60_000);
  const body = await readJsonBody(request);
  return createCheckout(request, env, user, String(body.product ?? body.plan ?? ""));
}

// The checkout <a> on the page is a plain link: a GET lands here and is
// forwarded to Stripe's hosted page.
export async function payCheckoutGet(request, env, { user }) {
  rateLimit(request, "checkout", 10, 60_000);
  const url = new URL(request.url);
  const product = url.searchParams.get("product") ?? url.searchParams.get("plan") ?? "";
  return createCheckout(request, env, user, product);
}

export async function payReturn(request, env) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id");
  if (sessionId && stripeEnv(env).key) {
    const session = await stripeRequest(env, `checkout/sessions/${encodeURIComponent(sessionId)}`).catch(() => null);
    const state = session?.status === "complete" ? "success" : session?.status === "open" ? "canceled" : session ? String(session.status ?? "unknown") : "unknown";
    return redirectTo(`${url.origin}/${state === "success" ? "" : "?checkout=" + state}`);
  }
  return redirectTo(`${url.origin}/?checkout=unknown`);
}

async function portal(request, env, user, pagePath) {
  const url = new URL(request.url);
  const origin = url.origin;
  const email = String(user.email ?? "").replace(/'/g, "");
  const found = await stripeRequest(env, `customers/search?query=${encodeURIComponent(`email:'${email}'`)}&limit=1`).catch(() => null);
  const customer = found?.data?.[0];
  if (!customer) return fail(404, "customer_not_found");
  const form = new URLSearchParams({ customer: customer.id, return_url: `${origin}${pagePath}?billing=portal` });
  const session = await stripeRequest(env, "billing_portal/sessions", { method: "POST", body: form });
  if (!session.url) throw new HttpError(502, "provider_failed");
  if (wantsHtml(request)) return redirectTo(session.url);
  return json({ portal_url: session.url });
}

export async function payPortalPost(request, env, { user }) {
  rateLimit(request, "portal", 10, 60_000);
  return portal(request, env, user, keptPage(new URL(request.url)));
}

export async function payPortalGet(request, env, { user }) {
  rateLimit(request, "portal", 10, 60_000);
  return portal(request, env, user, keptPage(new URL(request.url)));
}

export async function payStatus(request, env, { user } = {}) {
  const { key, mode } = stripeEnv(env);
  const answer = { keysBound: Boolean(key), mode, project: env.SHIPSITE_PROJECT_ID ?? null };
  answer.products = {};
  if (key) {
    for (const product of Object.keys(PRODUCTS)) {
      try { answer.products[product] = await findPrice(env, product); } catch { answer.products[product] = null; }
    }
  }
  if (user) {
    const ent = await entitlements(env, user.userId);
    answer.tier = ent.tier;
    answer.purchase_status = ent.purchase_status;
    answer.remaining_generations = ent.remaining;
  }
  return json(answer);
}

export async function payPlan(request, env, { user } = {}) {
  if (!user) return json({ tier: "free", limits: { metered_units_per_month: 0, pack_units: 0 }, remaining_generations: 0 });
  const ent = await entitlements(env, user.userId);
  const product = Object.values(PRODUCTS).find((spec) => spec.tier === ent.tier);
  return json({
    tier: ent.tier,
    limits: {
      metered_units_per_month: product?.monthly_allowance ?? 0,
      pack_units: product?.credits ?? (ent.tier === "pack" ? PRODUCTS.pack.credits : 0),
    },
    remaining_generations: ent.remaining,
  });
}

function timingSafeEqualHex(a, b) {
  const left = Buffer.from(String(a), "utf8");
  const right = Buffer.from(String(b), "utf8");
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

export async function payWebhook(request, env) {
  const { webhook } = stripeEnv(env);
  if (!webhook) return fail(503, "stripe_not_connected");
  const payload = await request.text();
  const header = request.headers.get("Stripe-Signature") ?? "";
  const parts = {};
  for (const piece of header.split(",")) {
    const [name, ...rest] = piece.split("=");
    if (name && rest.length) parts[name.trim()] = rest.join("=").trim();
  }
  const timestamp = Number(parts.t);
  const signature = parts.v1;
  if (!timestamp || !signature || Math.abs(Date.now() / 1000 - timestamp) > 600) return fail(400, "invalid_signature");
  const expected = await hmacSign(webhook, `${parts.t}.${payload}`);
  if (!timingSafeEqualHex(expected, signature)) return fail(400, "invalid_signature");
  let event;
  try { event = JSON.parse(payload); } catch { return fail(400, "invalid_signature"); }
  const seen = await env.DB
    .prepare("INSERT OR IGNORE INTO shipsite_payment_events (event_id, event_type, processed_at) VALUES (?, ?, ?)")
    .bind(String(event.id ?? ""), String(event.type ?? ""), nowIso())
    .run();
  if (!seen.meta.changes) return json({ received: true, duplicate: true });
  await applyEvent(env, event);
  return json({ received: true });
}

function fromUnix(seconds) {
  return Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;
}

async function applyEvent(env, event) {
  const type = String(event.type ?? "");
  const object = event?.data?.object ?? {};
  if (type === "checkout.session.completed") {
    // checkout_completed: Stripe reports the session paid, right after the
    // signature and dedupe gates (spec row 221).
    const props = {
      plan: object.metadata?.shipsite_tier_id ?? null,
      amount_usd: typeof object.amount_total === "number" ? object.amount_total / 100 : null,
    };
    if (stripeEnv(env).mode === "test") props.test = true;
    await recordPayEvent(env, "checkout_completed", props);
  }
  if (type === "checkout.session.completed") {
    const tierId = object.metadata?.shipsite_tier_id;
    const spec = PRODUCTS[tierId];
    const userId = object.client_reference_id || object.metadata?.shipsite_user_id;
    if (!spec || !userId) return;
    const providerRef = spec.mode === "subscription" ? String(object.subscription ?? object.id) : String(object.payment_intent ?? object.id);
    await env.DB
      .prepare("INSERT OR IGNORE INTO purchases (id, user_id, product, provider_ref, status, units_granted, period_start, period_end, created_at) VALUES (?, ?, ?, ?, 'active', ?, NULL, NULL, ?)")
      .bind(`pur_${randomHex(8)}`, userId, tierId, providerRef, spec.credits ?? 0, nowIso())
      .run();
    // purchase: the plan was actually granted, with the funnel that produced it.
    const props = {
      plan: tierId,
      amount_usd: typeof object.amount_total === "number" ? object.amount_total / 100 : null,
      offer: object.metadata?.shipsite_offer ?? null,
      variant: object.metadata?.shipsite_variant ?? null,
      moment: object.metadata?.shipsite_moment ?? null,
      ref: object.metadata?.shipsite_ref ?? null,
    };
    if (stripeEnv(env).mode === "test") props.test = true;
    await recordPayEvent(env, "purchase", props);
    return;
  }
  if (type === "invoice.paid") {
    const subscription = object.subscription;
    if (!subscription) return;
    const line = object.lines?.data?.[0];
    const period = line?.period ?? object.lines?.data?.find((l) => l?.period)?.period;
    await env.DB
      .prepare("UPDATE purchases SET status = 'active', period_start = ?, period_end = ? WHERE provider_ref = ?")
      .bind(fromUnix(period?.start), fromUnix(period?.end), String(subscription))
      .run();
    return;
  }
  if (type === "invoice.payment_failed") {
    if (!object.subscription) return;
    await env.DB.prepare("UPDATE purchases SET status = 'past_due' WHERE provider_ref = ? AND status = 'active'").bind(String(object.subscription)).run();
    return;
  }
  if (type === "customer.subscription.deleted") {
    await env.DB.prepare("UPDATE purchases SET status = 'canceled' WHERE provider_ref = ? AND status IN ('active','past_due')").bind(String(object.id)).run();
    return;
  }
  if (type === "charge.refunded" && object.amount_refunded >= object.amount && object.payment_intent) {
    await env.DB.prepare("UPDATE purchases SET status = 'refunded' WHERE provider_ref = ? AND status = 'active'").bind(String(object.payment_intent)).run();
    await recordPayEvent(env, "refund", {
      plan: object.metadata?.shipsite_tier_id ?? null,
      amount_usd: typeof object.amount === "number" ? object.amount / 100 : null,
    });
  }
}

function addMonths(date, months) {
  const out = new Date(date.getTime());
  const day = out.getUTCDate();
  out.setUTCMonth(out.getUTCMonth() + months);
  if (out.getUTCDate() !== day) out.setUTCDate(0);
  return out;
}

// The allowance window for a purchase: one month long, anchored at the
// purchase's period start, keyed `u<purchase id>:<window index>`. A pack's
// credits are one bucket for life, keyed `p<purchase id>`.
export function allowancePeriodKey(purchase, at = new Date()) {
  const anchor = new Date(purchase.period_start || purchase.created_at);
  if (Number.isNaN(anchor.getTime())) return null;
  let windowStart = anchor;
  for (let k = 0; k < 1200; k++) {
    const windowEnd = addMonths(windowStart, 1);
    if (windowStart <= at && at < windowEnd) return `${purchase.id}:${k}`;
    if (windowEnd <= at) { windowStart = windowEnd; continue; }
    return `${purchase.id}:0`;
  }
  return `${purchase.id}:1200`;
}

async function settledCount(env, userId, periodKey) {
  const row = await env.DB
    .prepare("SELECT COUNT(*) AS n FROM metered_usage WHERE user_id = ? AND route = ? AND period_key = ? AND status = 'settled'")
    .bind(userId, "cloud.generations", periodKey)
    .first();
  return row?.n ?? 0;
}

export async function entitlements(env, userId) {
  const rows = (await env.DB
    .prepare("SELECT id, product, status, units_granted, period_start, created_at FROM purchases WHERE user_id = ? ORDER BY created_at DESC")
    .bind(userId)
    .all()).results ?? [];
  const now = new Date();
  const subs = rows.filter((p) => (p.product === "pro_monthly" || p.product === "pro_annual") && p.status === "active");
  const packs = rows.filter((p) => p.product === "pack" && p.status === "active");
  let remaining = 0;
  let chargeKey = null;
  if (subs.length) {
    for (const sub of subs) {
      const key = allowancePeriodKey(sub, now);
      if (key) remaining += Math.max(0, (PRODUCTS[sub.product]?.monthly_allowance ?? 380) - (await settledCount(env, userId, key)));
    }
    chargeKey = allowancePeriodKey(subs[0], now);
  }
  for (const pack of packs) {
    const key = `p${pack.id}`;
    remaining += Math.max(0, (pack.units_granted || PRODUCTS.pack.credits) - (await settledCount(env, userId, key)));
  }
  if (!chargeKey && packs.length) chargeKey = `p${packs[0].id}`;
  const anyPack = rows.some((p) => p.product === "pack" && p.status === "active");
  const tier = subs.length ? PRODUCTS[subs[0].product].tier : anyPack ? "pack" : "free";
  const purchase_status = rows.length === 0 ? "none" : subs.length ? subs[0].status : packs.length ? "active" : (rows[0].status ?? "none");
  return { tier, purchase_status, remaining, chargeKey };
}

// The helpers /api/cloud/generations needs, re-exported from here so the
// entitlement model lives in one file.
export { sessionUser };
