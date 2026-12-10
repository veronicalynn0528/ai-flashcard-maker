// The metered cloud lane. Only POST /api/cloud/generations counts: the
// visitor's plan reserves one generation atomically, the model is called, and
// a failed call releases the reservation so no one pays for our provider's
// errors. A retried request with the same Idempotency-Key returns the stored
// result and never double-bills. Source text and results are stored for at
// most 7 days and swept by the hourly cron.

import { fail, json, nowIso, randomHex, rateLimit, readJsonBody, HttpError } from "./util.mjs";
import { PRODUCTS, allowancePeriodKey, entitlements } from "./pay.mjs";

const CARD_TYPES = new Set(["mixed", "qa", "terms"]);
const ROUTE = "cloud.generations";

export async function accountOverview(request, env, { user }) {
  const ent = await entitlements(env, user.userId);
  return json({ tier: ent.tier, remaining_generations: ent.remaining, purchase_status: ent.purchase_status });
}

function parseCards(content) {
  if (typeof content !== "string") return [];
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let data;
  try { data = JSON.parse(content.slice(start, end + 1)); } catch { return []; }
  const raw = Array.isArray(data?.cards) ? data.cards : Array.isArray(data) ? data : [];
  return raw
    .map((card) => ({
      front: String(card?.front ?? "").trim(),
      back: String(card?.back ?? "").trim(),
      source: typeof card?.source === "string" && card.source.trim() ? card.source.trim() : null,
      page: Number.isInteger(card?.page) ? card.page : null,
    }))
    .filter((card) => card.front && card.back)
    .slice(0, 30);
}

async function callModel(env, { sourceText, cardType, cardCount, includeCloze }) {
  const base = String(env.LLM_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/+$/, "");
  const model = env.LLM_MODEL || "gemini-flash-latest";
  const shape = cardType === "qa"
    ? "Every card is a question and its answer."
    : cardType === "terms"
      ? "Every card is a term on the front and its definition on the back."
      : "Mix question cards with term cards.";
  const system = [
    "You produce study flashcards from the material a student gives you.",
    shape,
    "Each card's source field quotes a short phrase copied exactly from the material that supports it; page stays null unless the material carries page numbers.",
    includeCloze
      ? "For cards whose sentence carries one key phrase, write the front with that phrase as underscores and keep the completed sentence as the back."
      : "",
    'Return strict JSON exactly in this shape: {"cards": [{"front": string, "back": string, "source": string, "page": null}]}.',
    `Produce exactly ${cardCount} cards. Each card stands on its own and is answerable without the surrounding text.`,
  ].filter(Boolean).join(" ");
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.LLM_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: sourceText },
      ],
      response_format: { type: "json_object" },
      temperature: 0.2,
    }),
  });
  if (!res.ok) throw new HttpError(502, "provider_failed", `provider_status_${res.status}`);
  const data = await res.json();
  const cards = parseCards(data?.choices?.[0]?.message?.content);
  if (!cards.length) throw new HttpError(502, "provider_failed", "unparsable_model_output");
  return cards;
}

async function storedResult(env, userId, idempotencyKey) {
  const row = await env.DB
    .prepare("SELECT id, result_json FROM cloud_generations WHERE user_id = ? AND idempotency_key = ? ORDER BY created_at DESC LIMIT 1")
    .bind(userId, idempotencyKey)
    .first();
  if (!row) return null;
  let cards = [];
  try { cards = JSON.parse(row.result_json ?? "[]"); } catch { cards = []; }
  return { generation_id: row.id, cards };
}

export async function cloudGeneration(request, env, { user }) {
  rateLimit(request, "cloud", 10, 60_000);
  const idempotencyKey = request.headers.get("Idempotency-Key") ?? "";
  if (!/^[A-Za-z0-9_.:-]{8,80}$/.test(idempotencyKey)) return fail(400, "invalid_idempotency_key");
  // A missing provider key answers before anything is reserved: the visitor is
  // never billed for a lane the site cannot currently serve.
  if (!env.LLM_API_KEY) return fail(503, "api_key_missing");

  const body = await readJsonBody(request, 200_000);
  const sourceText = String(body.source_text ?? "");
  if (!sourceText.trim() || sourceText.length > 100_000) return fail(400, "invalid_source");
  const cardType = CARD_TYPES.has(body.card_type) ? body.card_type : "mixed";
  const cardCount = Number.isInteger(body.card_count) ? Math.min(30, Math.max(1, body.card_count)) : 10;
  const includeCloze = Boolean(body.include_cloze);

  const ent = await entitlements(env, user.userId);
  if (ent.tier === "free") return fail(403, "upgrade_required");
  if (ent.remaining <= 0) return fail(429, "allowance_exceeded");
  const periodKey = ent.chargeKey ?? allowancePeriodKey({ period_start: nowIso(), created_at: nowIso() });

  // Idempotent reserve: one row per (user, route, key). A conflicting insert
  // means the same request is already running or has finished.
  const taken = await env.DB
    .prepare("SELECT id FROM metered_usage WHERE user_id = ? AND route = ? AND idempotency_key = ?")
    .bind(user.userId, ROUTE, idempotencyKey)
    .first();
  if (taken) {
    const stored = await storedResult(env, user.userId, idempotencyKey);
    return stored ?? fail(409, "idempotency_in_progress");
  }
  const usageId = `mu_${randomHex(8)}`;
  try {
    await env.DB
      .prepare("INSERT INTO metered_usage (id, user_id, route, period_key, idempotency_key, status, created_at) VALUES (?, ?, ?, ?, ?, 'reserved', ?)")
      .bind(usageId, user.userId, ROUTE, periodKey, idempotencyKey, nowIso())
      .run();
  } catch {
    const stored = await storedResult(env, user.userId, idempotencyKey);
    return stored ?? fail(409, "idempotency_in_progress");
  }

  try {
    const cards = await callModel(env, { sourceText, cardType, cardCount, includeCloze });
    const generationId = `gen_${randomHex(8)}`;
    await env.DB.batch([
      env.DB
        .prepare("INSERT INTO cloud_generations (id, user_id, source_text, result_json, status, idempotency_key, created_at, expires_at) VALUES (?, ?, ?, ?, 'done', ?, ?, ?)")
        .bind(generationId, user.userId, sourceText, JSON.stringify(cards), idempotencyKey, nowIso(), new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString()),
      env.DB.prepare("UPDATE metered_usage SET status = 'settled' WHERE id = ?").bind(usageId),
    ]);
    return json({ generation_id: generationId, cards });
  } catch (error) {
    await env.DB.prepare("UPDATE metered_usage SET status = 'released' WHERE id = ?").bind(usageId).run();
    throw error instanceof HttpError ? error : new HttpError(502, "provider_failed");
  }
}
