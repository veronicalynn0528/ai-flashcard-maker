// The site's contact form. Stores what a visitor sent in the platform's fixed
// contact table and answers { ok: true }; rate limited to 5 messages an hour
// per visitor. A scripted QA visit carries x-shipsite-qa-visit and counts on
// its own key, so a probe is never locked out by a shared office IP.

import { fail, json, nowIso, randomHex, isValidEmail, rateLimit, readJsonBody } from "./util.mjs";

export async function contact(request, env) {
  rateLimit(request, "contact", 5, 60 * 60 * 1000);
  const body = await readJsonBody(request);
  const name = String(body.name ?? "").trim();
  const email = String(body.email ?? "").trim();
  const message = String(body.message ?? "").trim();
  if (!message || message.length > 5000 || !isValidEmail(email)) return fail(400, "invalid_message");
  const id = `msg_${randomHex(8)}`; // "msg_" + 16 lowercase hex
  let path = new URL(request.url).pathname;
  const referer = request.headers.get("Referer");
  if (referer) {
    try { path = new URL(referer).pathname; } catch { /* keep the request path */ }
  }
  await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, path, JSON.stringify({ name, email, message }), nowIso())
    .run();
  return json({ ok: true });
}
