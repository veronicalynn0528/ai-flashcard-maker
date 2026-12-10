// The flashcard engine: pure functions, no DOM, no model, no site config.
// Everything a card needs to be honest lives here — each card quotes the
// exact source sentence it came from, so a visitor can check every card
// against their own material.

export type CardType = "qa" | "term" | "cloze";

export interface Flashcard {
  id: string;
  type: CardType;
  front: string;
  back: string;
  source: string;
}

export interface Passage {
  id: string;
  text: string;
  score: number;
  index: number;
  /** For PDF sources: the page the passage was read from. */
  page?: number;
}

const CUE_STRONG = /\b(is|are|was|were|means|refers to|is defined as|defined as|known as|called|consists of|composed of|occurs|produces|produced|causes|caused|allows|requires|converts|transforms|connects|forms|results in|leads to|because|therefore|as a result|in order to|so that)\b/i;
const TERM_LIKE = /\b([A-Z][a-z]{2,}(?:\s+[a-z]{2,})?|[A-Z]{2,}(?:[a-z]+)?)\b/g;

/** Split prose into sentences; tolerant of abbreviations, keeps dialogue. */
export function splitSentences(text: string): string[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];
  const rough = cleaned.match(/[^.!?…]+[.!?…]+(?=\s|$)|[^.!?…]+$/g) ?? [];
  const out: string[] = [];
  for (const raw of rough) {
    const sentence = raw.trim();
    if (sentence.length >= 12) out.push(sentence);
    else if (out.length) out[out.length - 1] += " " + sentence;
    else out.push(sentence);
  }
  return out;
}

/** Group sentences into passages of at most ~420 characters. */
export function buildPassages(text: string): Passage[] {
  const sentences = splitSentences(text);
  const passages: Passage[] = [];
  let current: string[] = [];
  let size = 0;
  const flush = () => {
    if (!current.length) return;
    passages.push({
      id: `p${passages.length}`,
      text: current.join(" "),
      score: 0,
      index: passages.length,
    });
    current = [];
    size = 0;
  };
  for (const sentence of sentences) {
    if (size + sentence.length > 420 && current.length) flush();
    current.push(sentence);
    size += sentence.length;
  }
  flush();
  // Score: cue phrases, term density, numerals, and a length sweet spot.
  const termCounts = new Map<string, number>();
  for (const match of text.matchAll(TERM_LIKE)) {
    const term = match[1].toLowerCase();
    termCounts.set(term, (termCounts.get(term) ?? 0) + 1);
  }
  for (const passage of passages) {
    let score = 0;
    if (CUE_STRONG.test(passage.text)) score += 3;
    for (const match of passage.text.matchAll(TERM_LIKE)) {
      const seen = termCounts.get(match[1].toLowerCase()) ?? 0;
      if (seen >= 2) score += 1;
    }
    if (/\d/.test(passage.text)) score += 1;
    if (passage.text.length >= 80 && passage.text.length <= 380) score += 2;
    const termRatio = (passage.text.match(TERM_LIKE) ?? []).length / Math.max(1, passage.text.split(" ").length);
    if (termRatio > 0.18) score += 1;
    passage.score = score;
  }
  return passages;
}

/** Pick the strongest passages, spread across the whole source. */
export function selectPassages(passages: Passage[], wanted: number): Passage[] {
  if (passages.length <= wanted) return [...passages];
  const ranked = [...passages].sort((a, b) => b.score - a.score);
  const picked: Passage[] = [];
  const zones = Math.min(wanted, 6);
  const zoneSize = Math.ceil(passages.length / zones);
  // One anchor per document zone first, so the deck reaches the end of the
  // source even when the fill below spends the rest on the strongest passages.
  for (let zone = 0; zone < zones; zone++) {
    const slice = passages.slice(zone * zoneSize, (zone + 1) * zoneSize);
    if (slice.length) picked.push(slice.reduce((best, p) => (p.score > best.score ? p : best), slice[0]));
  }
  const seen = new Set(picked.map((p) => p.id));
  for (const passage of ranked) {
    if (picked.length >= wanted) break;
    if (!seen.has(passage.id)) {
      picked.push(passage);
      seen.add(passage.id);
    }
  }
  return picked.slice(0, wanted).sort((a, b) => a.index - b.index);
}

/** How many cards the source can honestly support. */
export function planCardCount(text: string, setting: "auto" | "10" | "20" | "30"): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (setting !== "auto") return Number(setting);
  return Math.max(6, Math.min(24, Math.round(words / 55)));
}

/** A stable id for a card's content. */
function cardId(front: string, type: CardType): string {
  let hash = 5381;
  for (let i = 0; i < front.length; i++) hash = ((hash << 5) + hash + front.charCodeAt(i)) | 0;
  return `${type}-${(hash >>> 0).toString(36)}`;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 400) : "";
}

/** The exact sentence of the passage a card is about (fuzzy match). */
function matchSource(candidate: string, passageText: string): string {
  const sentences = splitSentences(passageText);
  if (!sentences.length) return passageText;
  if (!candidate) return sentences[0];
  const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  const wanted = norm(candidate);
  if (!wanted) return sentences[0];
  for (const sentence of sentences) {
    const s = norm(sentence);
    if (s === wanted || s.includes(wanted) || wanted.includes(s)) return sentence;
  }
  let best = sentences[0];
  let bestScore = -1;
  for (const sentence of sentences) {
    const a = new Set(norm(sentence).split(" "));
    const b = new Set(wanted.split(" "));
    let shared = 0;
    for (const word of a) if (b.has(word)) shared++;
    const score = shared / Math.max(1, Math.sqrt(a.size * b.size));
    if (score > bestScore) {
      bestScore = score;
      best = sentence;
    }
  }
  return best;
}

/** Cards the built-in extractor can draft without any model — the fallback
 * for a passage the model could not handle, and the offline floor. */
export function heuristicCards(passage: Passage, allowTerms: boolean): Flashcard[] {
  const sentences = splitSentences(passage.text);
  const cards: Flashcard[] = [];
  for (const sentence of sentences) {
    const cue = sentence.match(/^(.{3,60}?)\s+\b(is|are|was|were|means|refers to|is defined as|consists of|occurs|produces|causes|allows|requires|converts|forms)\b(.{10,})$/i);
    if (cue) {
      const term = cue[1].replace(/^(the|a|an|its|their|these|those|this)\s+/i, "").replace(/[,.]$/, "");
      const verb = cue[2].toLowerCase();
      const rest = (cue[2] + cue[3]).replace(/\s+/g, " ").trim().replace(/[.]$/, "");
      const front = `What ${verb === "are" || verb === "were" ? "are" : "is"} ${term}?`;
      cards.push({
        id: cardId(front, "qa"),
        type: "qa",
        front,
        back: rest.charAt(0).toUpperCase() + rest.slice(1) + ".",
        source: sentence,
      });
      continue;
    }
    if (allowTerms) {
      const terms = [...sentence.matchAll(TERM_LIKE)].map((m) => m[1]).filter((t) => t.length > 4);
      const term = terms.find((t) => sentence.toLowerCase().split(t.toLowerCase()).length > 2);
      if (term) {
        cards.push({
          id: cardId(`Define: ${term}`, "term"),
          type: "term",
          front: `Define: ${term}`,
          back: sentence.trim(),
          source: sentence,
        });
      }
    }
  }
  return cards.slice(0, 2);
}

/** A cloze card from a sentence: hide the strongest fact. */
export function clozeFromSentence(sentence: string): Flashcard | null {
  const number = sentence.match(/\b(\d[\d,.]*(?:\s?(?:%|percent|years|million|billion|degrees|kJ|kcal|grams?|kg|m|km|cm|mm))?)\b/);
  const proper = [...sentence.matchAll(/\b([A-Z][a-z]{3,})\b/g)].map((m) => m[1]);
  const target = number?.[1] ?? proper.find((term) => !sentence.startsWith(term));
  if (!target) return null;
  const front = sentence.replace(target, "______");
  if (front === sentence) return null;
  return { id: cardId(front, "cloze"), type: "cloze", front, back: target, source: sentence };
}

/** Cards from a model reply: tolerant of prose around the JSON, of single
 * quotes, of trailing commas. Returns drafts with a passage hint attached. */
export function parseModelCards(raw: string): (Flashcard & { passageIndex: number })[] {
  const start = raw.indexOf("[");
  const end = raw.lastIndexOf("]");
  if (start === -1 || end <= start) return [];
  let slice = raw.slice(start, end + 1);
  slice = slice.replace(/,\s*([\]}])/g, "$1");
  let entries: unknown;
  try {
    entries = JSON.parse(slice);
  } catch {
    try {
      entries = JSON.parse(slice.replace(/'/g, '"'));
    } catch {
      return [];
    }
  }
  if (!Array.isArray(entries)) return [];
  const drafts: (Flashcard & { passageIndex: number })[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const front = clean(record.front ?? record.question ?? record.term);
    const back = clean(record.back ?? record.answer ?? record.definition);
    if (!front || !back) continue;
    const sourceRaw = clean(record.source ?? record.sourceSentence ?? record.quote);
    const passageIndex = Math.max(0, (Number(record.passage ?? record.index ?? 1) || 1) - 1);
    const type: CardType = record.type === "term" ? "term" : "qa";
    drafts.push({ id: cardId(front, type), type, front, back, source: sourceRaw, passageIndex });
  }
  return drafts;
}

/** Make every source line quote the real source text. */
export function bindSources(drafts: (Flashcard & { passageIndex: number })[], passages: Passage[]): Flashcard[] {
  const bound: Flashcard[] = [];
  const perPassage = new Map<string, number>();
  for (const draft of drafts) {
    const passage = passages[Math.min(draft.passageIndex, passages.length - 1)] ?? passages[0];
    if (!passage) continue;
    const seen = perPassage.get(passage.id) ?? 0;
    if (seen >= 3) continue;
    perPassage.set(passage.id, seen + 1);
    bound.push({ id: draft.id, type: draft.type, front: draft.front, back: draft.back, source: matchSource(draft.source || draft.back, passage.text) });
  }
  return bound;
}

/** Drop near-duplicate fronts (normalized trigram overlap). */
export function dedupeCards(cards: Flashcard[]): Flashcard[] {
  const kept: Flashcard[] = [];
  const sig = (value: string) => {
    const s = value.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
    const set = new Set<string>();
    for (let i = 0; i < s.length - 2; i++) set.add(s.slice(i, i + 3));
    return set;
  };
  const signatures: Set<string>[] = [];
  for (const card of cards) {
    const set = sig(card.front);
    const duplicate = signatures.some((existing) => {
      let shared = 0;
      for (const gram of set) if (existing.has(gram)) shared++;
      return shared / Math.max(1, Math.min(set.size, existing.size)) > 0.72;
    });
    if (!duplicate) {
      kept.push(card);
      signatures.push(set);
    }
  }
  return kept;
}

/** The prompt for one batch of passages. English only (first release). */
export function buildCardPrompt(batch: Passage[], perPassageCards: 1 | 2): { system: string; user: string } {
  const listed = batch.map((p, i) => `[${i + 1}] ${p.text}`).join("\n\n");
  const ask = perPassageCards === 2
    ? `For EACH numbered passage write up to TWO flashcards (the two most testable facts).`
    : `For EACH numbered passage write exactly ONE flashcard.`;
  return {
    system: "You write study flashcards for a student. You answer with a JSON array and nothing else — no prose before or after.",
    user: `Passages from the student's notes:\n\n${listed}\n\n${ask} Write JSON objects with keys "passage" (the passage number), "type" ("qa" for question-answer, "term" for a definition), "front" (the question, or "Define: X"), "back" (the answer, one or two sentences), and "source" (copy ONE full sentence exactly as it appears in that passage). Output only the JSON array.`,
  };
}

// ----- Export formats -----

function csvCell(value: string): string {
  const cell = value.replace(/\r?\n/g, " ").replace(/"/g, '""');
  return /[",\t]/.test(cell) ? `"${cell}"` : cell;
}

/** CSV with a UTF-8 BOM so spreadsheets open it correctly. */
export function toCsv(cards: Flashcard[]): string {
  const rows = [["Front", "Back", "Source", "Type"], ...cards.map((c) => [c.front, c.back, c.source, c.type])];
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

/** Four-column TSV (UTF-8, no BOM): Front, Back, Source, Type — ready for
 * spaced-repetition importers that map columns. */
export function toTsv(cards: Flashcard[]): string {
  const cell = (value: string) => value.replace(/\r?\n/g, " ").replace(/\t/g, "    ");
  return cards.map((c) => [c.front, c.back, c.source, c.type].map(cell).join("\t")).join("\n");
}

export interface DeckJson {
  name: string;
  createdAt: string;
  cards: { type: CardType; front: string; back: string; source: string }[];
}

export function toJson(cards: Flashcard[], name: string): string {
  const deck: DeckJson = {
    name,
    createdAt: new Date().toISOString(),
    cards: cards.map(({ type, front, back, source }) => ({ type, front, back, source })),
  };
  return JSON.stringify(deck, null, 2);
}

export function fileStem(name: string): string {
  return name
    .replace(/\.(csv|tsv|json|txt|md|pdf)$/i, "")
    .replace(/[^\w\- ]+/g, " ")
    .trim()
    .slice(0, 60) || "deck";
}
