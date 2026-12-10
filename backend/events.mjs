// The site's event record: POST /api/_site/events. One row per key action,
// id "evt_" + 16 hex. purchase, refund, checkout_started and checkout_completed
// are the Worker's own rows (id "evs_", backend/pay.mjs) and are refused here
// with a 400: a browser can send anything, and a payment the page reported is
// no payment. Rate limited to 120 events a minute per visitor; a scripted QA
// visit carries x-shipsite-qa-visit and counts on its own key, like contact.

import { fail, json, nowIso, randomHex, rateLimit, readJsonBody } from "./util.mjs";

const NAME_RE = /^[a-z][a-z0-9_]{0,39}$/;
const WORKER_ONLY = new Set(["purchase", "refund", "checkout_started", "checkout_completed"]);

export async function recordEvent(request, env) {
  rateLimit(request, "events", 120, 60_000);
  const body = await readJsonBody(request);
  const name = String(body.name ?? "");
  if (!NAME_RE.test(name)) return fail(400, "invalid_name");
  if (WORKER_ONLY.has(name)) return fail(400, "worker_only_event");
  let path = new URL(request.url).pathname;
  const referer = request.headers.get("Referer");
  if (referer) {
    try { path = new URL(referer).pathname; } catch { /* keep the request path */ }
  }
  const props = body.props ?? {};
  if (typeof props !== "object" || Array.isArray(props)) return fail(400, "invalid_props");
  const propsJson = JSON.stringify(props);
  if (propsJson.length > 4096) return fail(400, "invalid_props");
  const sid = String(body.sid ?? "").slice(0, 64);
  const id = `evt_${randomHex(8)}`; // "evt_" + 16 lowercase hex
  try {
    await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, name, path, propsJson, nowIso(), sid)
      .run();
  } catch (error) {
    // A measurement write must never turn a visitor's beacon into a 500:
    // the page already answered everything it was asked. Logged, dropped.
    console.error("events insert failed:", error?.message ?? error);
  }
  return json({ ok: true });
}

// The Worker's own rows (payments, refunds): id "evs_" + 16 hex, never "evt_".
// Shipsite counts revenue only from these. Free-first launch records none
// until the owner connects payments and checkout goes live.
export async function recordWorkerEvent(env, name, path, props) {
  if (!env.DB) return;
  await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(`evs_${randomHex(8)}`, name, path ?? "", JSON.stringify(props ?? {}), nowIso(), "")
    .run();
}
