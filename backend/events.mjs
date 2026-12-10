// The site's event record: POST /api/_site/events stores one row per event the
// pages report (the measurement kit's page_view / task_* / export and the plan's
// own track() calls) into shipsite_events, for the owner's Studio. Rate limited
// to 120 events a minute per visitor (a scripted QA visit carries
// x-shipsite-qa-visit and counts on its own key, so a probe is never locked out
// by a shared office IP). Refused outright: the payment platform's own event
// names — purchase / refund / checkout_* are written from the provider's
// webhook, never from a browser body.

import { JSON_HEADERS, fail, nowIso, randomHex, readJsonBody } from "./util.mjs";

const NAME = /^[a-z][a-z0-9_]{1,39}$/;
const SID = /^[0-9a-f]{16}$/;
const REFUSED = new Set(["checkout_started", "checkout_completed", "purchase", "refund"]);

export async function eventsRecord(request, env) {
  if (!env.DB) return fail(503, "no_database");
  const body = await readJsonBody(request);
  const name = String(body.name ?? "");
  if (!NAME.test(name)) return fail(400, "invalid_name");
  if (REFUSED.has(name)) return fail(400, "reserved_name");
  let path = String(body.path ?? "/");
  if (!path.startsWith("/") || path.length > 300) path = "/";
  const props = body.props !== null && typeof body.props === "object" && !Array.isArray(body.props) ? body.props : {};
  const jsonProps = JSON.stringify(props);
  if (jsonProps.length > 2000) return fail(400, "props_too_large");
  const sid = typeof body.sid === "string" && SID.test(body.sid) ? body.sid : "";
  const id = `evt_${randomHex(8)}`; // "evt_" + 16 lowercase hex
  await env.DB
    .prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, name, path, jsonProps, nowIso(), sid)
    .run();
  return new Response(null, { status: 204, headers: JSON_HEADERS });
}

// The Worker's own funnel rows (checkout_started / checkout_completed / purchase
// / refund, owner-accounts.md "Events"): written straight into shipsite_events
// with the "evs_" id prefix, best-effort — a measurement row never fails a
// checkout or a webhook.
export async function recordPayEvent(env, name, props) {
  try {
    await env.DB
      .prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(`evs_${randomHex(8)}`, name, "/", JSON.stringify(props), nowIso(), "")
      .run();
  } catch {
    // measurement is never worth a failed payment path
  }
}
