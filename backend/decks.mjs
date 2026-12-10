// Deck sync for signed-in visitors. Every deck belongs to its user; updates
// carry expected_revision and answer 409 revision_conflict when the stored
// revision moved; an Idempotency-Key on POST replays the created deck.

import { fail, json, nowIso, randomHex, readJsonBody, HttpError } from "./util.mjs";

const MAX_CARDS = 500;

function cleanCards(cardsIn) {
  if (!Array.isArray(cardsIn)) throw new HttpError(400, "invalid_deck");
  const cards = cardsIn.slice(0, MAX_CARDS).map((card) => ({
    front: String(card?.front ?? "").trim(),
    back: String(card?.back ?? "").trim(),
    source: typeof card?.source === "string" && card.source.trim() ? card.source.trim() : null,
    page: Number.isInteger(card?.page) ? card.page : null,
  })).filter((card) => card.front && card.back);
  if (!cards.length) throw new HttpError(400, "invalid_deck");
  return cards;
}

function deckBody(row) {
  return { id: row.id, title: row.title, cards: JSON.parse(row.cards_json), revision: row.revision, created_at: row.created_at, updated_at: row.updated_at };
}

export async function deckList(request, env, { user }) {
  const rows = (await env.DB
    .prepare("SELECT id, title, cards_json, revision, created_at, updated_at FROM decks WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200")
    .bind(user.userId)
    .all()).results ?? [];
  return json({ decks: rows.map(deckBody) });
}

export async function deckCreate(request, env, { user }) {
  const body = await readJsonBody(request, 800_000);
  const title = String(body.title ?? "").trim();
  if (!title || title.length > 200) return fail(400, "invalid_deck");
  const cards = cleanCards(body.cards);
  const idempotencyKey = request.headers.get("Idempotency-Key");
  if (idempotencyKey) {
    const existing = await env.DB
      .prepare("SELECT id, title, cards_json, revision, created_at, updated_at FROM decks WHERE user_id = ? AND idempotency_key = ?")
      .bind(user.userId, idempotencyKey)
      .first();
    if (existing) return json(deckBody(existing), 201);
  }
  const id = `deck_${randomHex(8)}`;
  const at = nowIso();
  await env.DB
    .prepare("INSERT INTO decks (id, user_id, title, cards_json, revision, idempotency_key, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)")
    .bind(id, user.userId, title, JSON.stringify(cards), idempotencyKey ?? null, at, at)
    .run();
  return json({ id, title, cards, revision: 1, created_at: at, updated_at: at }, 201);
}

export async function deckUpdate(request, env, { user, params }) {
  const id = params.id;
  const body = await readJsonBody(request, 800_000);
  const row = await env.DB.prepare("SELECT id, title, cards_json, revision, created_at, updated_at FROM decks WHERE user_id = ? AND id = ?").bind(user.userId, id).first();
  if (!row) return fail(404, "deck_not_found");
  if (!Number.isInteger(body.expected_revision) || body.expected_revision !== row.revision) return fail(409, "revision_conflict");
  const cards = cleanCards(body.cards ?? JSON.parse(row.cards_json));
  const title = String(body.title ?? row.title).trim() || row.title;
  const revision = row.revision + 1;
  const at = nowIso();
  const updated = await env.DB
    .prepare("UPDATE decks SET title = ?, cards_json = ?, revision = ?, updated_at = ?, idempotency_key = NULL WHERE id = ? AND revision = ?")
    .bind(title, JSON.stringify(cards), revision, at, id, row.revision)
    .run();
  if (!updated.meta.changes) return fail(409, "revision_conflict");
  return json({ id, title, cards, revision, created_at: row.created_at, updated_at: at });
}

export async function deckDelete(request, env, { user, params }) {
  const deleted = await env.DB.prepare("DELETE FROM decks WHERE user_id = ? AND id = ?").bind(user.userId, params.id).run();
  if (!deleted.meta.changes) return fail(404, "deck_not_found");
  return json({ deleted: true });
}
