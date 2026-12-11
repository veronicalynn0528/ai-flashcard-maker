// The platform's event record: the site's measurement kit POSTs each event it
// reports (page_view, task_start, task_complete, export, …) to
// POST /api/_site/events, and this stores each one in D1 (table
// shipsite_events). probeSafe and a generous limit keep a scripted QA visit or
// a busy session from locking the route out.

import { fail, json, nowIso, randomHex, rateLimit, readJsonBody } from "./util.mjs";

const NAMES = /^[a-z][a-z_]{1,31}$/;
// Payment names are the Worker's alone (owner-accounts.md: only its own code
// writes them, with "evs_" ids): a browser claiming a purchase is no purchase.
const RESERVED = new Set(["purchase", "refund", "checkout_started", "checkout_completed"]);

export async function siteEvents(request, env) {
  rateLimit(request, "site-events", 240, 60 * 1000);
  const body = await readJsonBody(request);
  const name = String(body.name ?? "");
  if (!NAMES.test(name) || RESERVED.has(name)) return fail(400, "invalid_event");
  const path = typeof body.path === "string" && body.path ? body.path.slice(0, 512) : "/";
  const sid = typeof body.sid === "string" && /^[0-9a-f]{8,32}$/.test(body.sid) ? body.sid : null;
  const props = body.props && typeof body.props === "object" && !Array.isArray(body.props) ? body.props : {};
  const id = `evt_${randomHex(8)}`; // "evt_" + 16 lowercase hex
  await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, sid, props, occurred_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, name, path, sid, JSON.stringify(props), nowIso())
    .run();
  return json({ ok: true });
}
