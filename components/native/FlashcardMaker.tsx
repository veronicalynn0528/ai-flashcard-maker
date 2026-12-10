"use client";

// The flashcard workbench: the site's tool, wired to the tool spec's DOM
// contract — data-capability / data-operation / data-state on the root,
// data-tool-input on every input, one data-tool-output element that stays
// empty before the first run. Everything runs in the visitor's browser: notes,
// files, cards and exports never leave the page. Drafting uses the open
// Qwen2.5-0.5B-Instruct model through Transformers.js — WebGPU when the
// browser has it, WASM otherwise, downloaded from Hugging Face on first use
// and cached. Passages the model cannot draft fall back to the deterministic
// cue reader in lib/flashcards.ts, and the visitor is told so.
// This site launches free-first (owner-accounts.md): no checkout or sign-in
// control renders anywhere — the paid options are a link to the pricing page.

import { useCallback, useEffect, useRef, useState } from "react";
import { ORT_WASM_BASE } from "@/lib/ort-pin";
import { uiStringsFor } from "@/lib/ui-strings";
import { track, trackSeen } from "@/lib/shipsite-events";
import {
  bindSources,
  buildCardPrompt,
  buildPassages,
  clozeFromSentence,
  dedupeCards,
  fileStem,
  heuristicCards,
  parseModelCards,
  planCardCount,
  selectPassages,
  splitSentences,
  toCsv,
  toJson,
  toTsv,
  type CardType,
  type Flashcard,
  type Passage,
} from "@/lib/flashcards";

type Strings = ReturnType<typeof uiStringsFor>;

const MODEL_ID = "onnx-community/Qwen2.5-0.5B-Instruct";
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_CHARS = 100_000;
const MAX_PDF_PAGES = 40;
const HARD_CARD_CAP = 40;
const DECKS_KEY = "fmk.decks.v1";
const DRAFT_KEY = "fmk.draft.v1";

// The model is downloaded once per page and reused across runs; a failure is
// remembered so later runs go straight to the deterministic fallback.
let generatorCache: Generator | null = null;
let generatorFailed = false;

// The opening notes: the same real study notes the first acceptance sample
// uses, so the tool's opening example runs on the very first click.
const EXAMPLE_NOTES =
  "Photosynthesis is the process by which plants convert light energy into chemical energy stored in glucose. Chlorophyll is the green pigment that absorbs light energy. The light-dependent reactions occur in the thylakoid membranes and produce ATP and NADPH. The Calvin cycle occurs in the stroma and uses ATP and NADPH to build sugar molecules. Stomata allow carbon dioxide to enter leaves, but water can also leave through them.";

type Phase = "idle" | "working" | "result" | "error";
type WorkPassage = Passage & { page?: number };
type DeckCard = Flashcard & { page?: number };
type SavedDeck = { id: string; name: string; createdAt: string; cards: DeckCard[] };
type Generator = (
  messages: { role: string; content: string }[],
  options: Record<string, unknown>,
) => Promise<unknown>;

class PageLimitError extends Error {
  pages: number;
  constructor(pages: number) {
    super(`pdf has ${pages} pages`);
    this.pages = pages;
  }
}

const fill = (template: string, vars: Record<string, string>): string =>
  template.replace(/\{(\w+)\}/g, (_, key: string) => vars[key] ?? "");

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---- The model, loaded once per page and cached in module scope ----

async function ensureGenerator(
  onProgress: (p: { loaded: number; total: number }) => void,
): Promise<Generator> {
  const transformers = (await import("@huggingface/transformers")) as any;
  transformers.env.allowLocalModels = false;
    // The engine wasm ships over the per-file deploy limit; load it from
    // jsDelivr at the pinned lockfile version instead (lib/ort-pin.ts).
    transformers.env.backends.onnx.wasm.wasmPaths = ORT_WASM_BASE;
  const fileProgress = new Map<string, { loaded: number; total: number }>();
  const progress_callback = (info: any) => {
    if (
      info?.status === "progress" &&
      typeof info.loaded === "number" &&
      typeof info.total === "number" &&
      typeof info.file === "string"
    ) {
      fileProgress.set(info.file, { loaded: info.loaded, total: info.total });
      let loaded = 0;
      let total = 0;
      for (const entry of fileProgress.values()) {
        loaded += entry.loaded;
        total += entry.total;
      }
      onProgress({ loaded, total });
    }
  };
  const make = (device: string, dtype: string): Promise<Generator> =>
    transformers.pipeline("text-generation", MODEL_ID, { device, dtype, progress_callback });
  const hasGpu = typeof navigator !== "undefined" && "gpu" in navigator;
  if (hasGpu) {
    try {
      return await make("webgpu", "q4f16");
    } catch {
      // WebGPU present but the adapter or build failed: fall through to WASM.
    }
  }
  return make("wasm", "q4");
}

function assistantText(output: unknown): string {
  const first = Array.isArray(output) ? (output as unknown[])[0] : output;
  const gen = (first as { generated_text?: unknown } | undefined)?.generated_text;
  if (typeof gen === "string") return gen;
  if (Array.isArray(gen)) {
    const last = gen[gen.length - 1];
    if (typeof last === "string") return last;
    if (last && typeof (last as { content?: unknown }).content === "string") {
      return String((last as { content: string }).content);
    }
  }
  return "";
}

async function readPdfPages(
  file: File,
  onPage: (page: number, total: number) => void,
  token: { cancelled: boolean },
): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({
    data,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    wasmUrl: "/pdfjs/wasm/",
  });
  const doc = await task.promise;
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new PageLimitError(doc.numPages);
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      if (token.cancelled) throw new DOMException("cancelled", "AbortError");
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const text = (content.items as Array<{ str?: string }>)
        .map((item) => item.str ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      pages.push(text);
      onPage(p, doc.numPages);
    }
    return pages.filter(Boolean);
  } finally {
    await task.destroy();
  }
}

export default function FlashcardMaker({ language }: { language: string }) {
  const t = uiStringsFor(language);

  const [phase, setPhase] = useState<Phase>("idle");
  const [stage, setStage] = useState("");
  const [progress, setProgress] = useState(0);
  const [detail, setDetail] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [errorText, setErrorText] = useState("");
  const [errorReason, setErrorReason] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [deck, setDeck] = useState<{ name: string; from: string; cards: DeckCard[]; passages: WorkPassage[] } | null>(null);
  const [failedList, setFailedList] = useState<WorkPassage[]>([]);
  const [fileMeta, setFileMeta] = useState<{ name: string; size: number } | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [cardType, setCardType] = useState("mixed");
  const [cardCount, setCardCount] = useState("10");
  const [includeCloze, setIncludeCloze] = useState("no");
  const [notesLen, setNotesLen] = useState(EXAMPLE_NOTES.length);
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [undoCards, setUndoCards] = useState<DeckCard[]>([]);
  const [undoIndex, setUndoIndex] = useState<number[]>([]);
  const [showDecks, setShowDecks] = useState(false);
  const [savedDecks, setSavedDecks] = useState<SavedDeck[]>([]);
  const [mergeIds, setMergeIds] = useState<string[]>([]);
  const [undoMergeId, setUndoMergeId] = useState<string | null>(null);
  const [waitDismissed, setWaitDismissed] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [study, setStudy] = useState<{ open: boolean; order: number[]; position: number; flipped: boolean }>({
    open: false,
    order: [],
    position: 0,
    flipped: false,
  });

  const notesRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const workingRef = useRef(false);
  const cancelRef = useRef(false);
  // Measurement (owner-accounts.md "Events"): the deck's id is minted when the
  // visitor first acts on a deck; card edits are counted for deck_confirmed;
  // each upgrade-offer moment reports once per visit.
  const deckIdRef = useRef("");
  const editedCountRef = useRef(0);
  const upgradeSeenRef = useRef<Set<string>>(new Set());
  const deckId = () => (deckIdRef.current ||= `deck_${Math.random().toString(16).slice(2, 10)}`);
  const reportUpgradeOffer = (moment: "wait" | "result") => {
    if (upgradeSeenRef.current.has(moment)) return;
    upgradeSeenRef.current.add(moment);
    track("upgrade_offer_shown", { moment, target_tier: "pro" });
  };

  const hasMaterial = notesLen > 0 || fileMeta !== null;

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast((current) => (current === message ? "" : current)), 4000);
  }, []);

  // Draft persistence (page switches keep the draft) + saved decks, once.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const draft = JSON.parse(raw) as { notes?: string; settings?: { type?: string; count?: string; cloze?: string } };
        if (draft.notes && draft.notes.trim() && notesRef.current) {
          notesRef.current.value = draft.notes;
          setNotesLen(draft.notes.trim().length);
        }
        if (draft.settings?.type) setCardType(draft.settings.type);
        if (draft.settings?.count) setCardCount(draft.settings.count);
        if (draft.settings?.cloze) setIncludeCloze(draft.settings.cloze);
      }
      const decksRaw = window.localStorage.getItem(DECKS_KEY);
      if (decksRaw) setSavedDecks(JSON.parse(decksRaw) as SavedDeck[]);
    } catch {
      // Private mode or unreadable storage: start fresh.
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        const notes = notesRef.current?.value ?? "";
        window.localStorage.setItem(
          DRAFT_KEY,
          JSON.stringify({ notes, settings: { type: cardType, count: cardCount, cloze: includeCloze } }),
        );
      } catch {
        // Storage unavailable: the draft still lives for this page view.
      }
    }, 400);
    return () => window.clearTimeout(id);
  }, [notesLen, cardType, cardCount, includeCloze]);

  useEffect(() => {
    if (phase !== "working") return;
    const started = Date.now();
    setElapsed(0);
    const id = window.setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  // ---- the run ----

  const run = useCallback(async () => {
    if (workingRef.current) return;
    const notes = (notesRef.current?.value ?? "").trim();
    const file = fileRef.current?.files?.[0] ?? null;
    if (!notes && !file) {
      setPhase("error");
      setErrorReason("errorMaterialRequired");
      setErrorText(t.errorMaterialRequired);
      notesRef.current?.focus();
      return;
    }
    workingRef.current = true;
    cancelRef.current = false;
    const token = { cancelled: false };
    setPhase("working");
    setDeck(null);
    deckIdRef.current = "";
    editedCountRef.current = 0;
    setErrorText("");
    setErrorReason("");
    setWarnings([]);
    setFailedList([]);
    setConfirmed(false);
    setEditingKey(null);
    setStudy({ open: false, order: [], position: 0, flipped: false });
    setStage(t.stagePreparing);
    setProgress(3);
    setDetail(t.stagePreparing);

    const fail = (reason: string, message: string) => {
      workingRef.current = false;
      setPhase("error");
      setErrorReason(reason);
      setErrorText(message);
      setProgress(0);
    };
    const stop = () => {
      workingRef.current = false;
      setPhase("idle");
      setProgress(0);
      showToast(t.cancelStopped);
    };

    try {
      let text = notes;
      const passages: WorkPassage[] = [];
      const warnings: string[] = [];
      let deckName = t.defaultDeckName;
      let pageTagged = false;
      let fileUsed = false;

      if (file) {
        fileUsed = true;
        const name = file.name.toLowerCase();
        const typeOk =
          /\.(txt|md|pdf)$/.test(name) || /^(text\/plain|text\/markdown|application\/pdf)$/.test(file.type);
        if (!typeOk) {
          fail("errorFileUnsupported", t.errorFileUnsupported);
          return;
        }
        if (file.size > MAX_FILE_BYTES) {
          fail("errorFileTooLarge", t.errorFileTooLarge);
          return;
        }
        deckName = fileStem(file.name);
        if (name.endsWith(".pdf")) {
          setReadingFile(true);
          let pages: string[] = [];
          try {
            pages = await readPdfPages(
              file,
              (page, total) => {
                setStage(t.stagePdfRead);
                setDetail(fill(t.progressDetailPages, { page: String(page), total: String(total) }));
                setProgress(3 + Math.round((page / total) * 9));
              },
              token,
            );
          } catch (err) {
            if (token.cancelled || (err as { name?: string })?.name === "AbortError") {
              setReadingFile(false);
              stop();
              return;
            }
            if (err instanceof PageLimitError) {
              fail("errorFilePages", fill(t.errorFilePages, { pages: String(err.pages) }));
              return;
            }
            pages = [];
          } finally {
            setReadingFile(false);
          }
          if (pages.join("").length < 40) {
            if (notes) {
              warnings.push(t.errorPdfNoTextWithNotes);
            } else {
              fail("errorPdfNoText", t.errorPdfNoText);
              return;
            }
          } else {
            for (let i = 0; i < pages.length; i += 1) {
              for (const p of buildPassages(pages[i])) {
                passages.push({ ...p, id: `pg${i + 1}-${p.id}`, page: i + 1 });
              }
            }
            pageTagged = true;
          }
        } else {
          const content = (await file.text()).replace(/\s+/g, " ").trim();
          if (content) text = notes ? `${notes}\n\n${content}` : content;
        }
      }

      if (!pageTagged) for (const p of buildPassages(text)) passages.push(p);
      passages.forEach((p, i) => {
        p.index = i;
      });

      if (passages.reduce((sum, p) => sum + p.text.length, 0) > MAX_CHARS) {
        fail("errorNotesTooLong", t.errorNotesTooLong);
        return;
      }
      if (!passages.length) {
        fail("errorRunFailed", t.errorRunFailed);
        return;
      }

      const wanted = Math.min(planCardCount(text, cardCount as "auto" | "10" | "20" | "30"), HARD_CARD_CAP);
      const selected = selectPassages(passages, Math.min(passages.length, Math.max(3, Math.ceil(wanted / 2))));

      // The model: downloaded once from Hugging Face, cached by the browser.
      let generator: Generator | null = null;
      if (generatorFailed) {
        warnings.push(t.errorModelFallback);
      } else if (!generatorCache) {
        setStage(t.stageModelDownload);
        setProgress(12);
        setDetail(t.stageModelDownload);
        try {
          generator = await ensureGenerator((p) => {
            if (p.total > 0) {
              setProgress(12 + Math.round((p.loaded / p.total) * 34));
              setDetail(`${t.stageModelDownload} · ${Math.round(p.loaded / 1_000_000)} / ${Math.round(p.total / 1_000_000)} MB`);
            }
          });
          generatorCache = generator;
        } catch {
          generatorFailed = true;
          generator = null;
          warnings.push(t.errorModelFallback);
        }
      } else {
        generator = generatorCache;
      }
      if (token.cancelled) {
        stop();
        return;
      }

      setStage(t.stageDrafting);
      const batches = chunk(selected, 2);
      const drafts: (Flashcard & { passageIndex: number; page?: number })[] = [];
      const failed: WorkPassage[] = [];
      const batchTimes: number[] = [];
      for (let i = 0; i < batches.length; i += 1) {
        if (token.cancelled) {
          stop();
          return;
        }
        const batchStart = Date.now();
        let got = 0;
        if (generator) {
          try {
            const { system, user } = buildCardPrompt(batches[i], 2);
            const output = await generator(
              [
                { role: "system", content: system },
                { role: "user", content: user },
              ],
              { max_new_tokens: 280, do_sample: false },
            );
            const parsed = parseModelCards(assistantText(output));
            for (const draft of parsed) {
              const local = Math.max(0, Math.min(draft.passageIndex, batches[i].length - 1));
              drafts.push({ ...draft, passageIndex: i * 2 + local, page: batches[i][local]?.page });
            }
            got = parsed.length;
          } catch {
            // This batch falls to the cue reader below.
          }
        }
        if (!got) {
          for (let j = 0; j < batches[i].length; j += 1) {
            for (const card of heuristicCards(batches[i][j], true)) {
              drafts.push({ ...card, passageIndex: i * 2 + j, page: batches[i][j].page });
            }
          }
          if (generator) failed.push(...batches[i]);
        }
        batchTimes.push(Date.now() - batchStart);
        const done = i + 1;
        const avg = batchTimes.reduce((a, b) => a + b, 0) / done;
        setProgress(48 + Math.round((done / batches.length) * 44));
        setDetail(
          `${t.stageDrafting} · ${fill(t.progressDetailChunks, { done: String(done), total: String(batches.length) })} · ${fill(t.progressEstimate, { seconds: String(Math.max(1, Math.round(((batches.length - done) * avg) / 1000))) })}`,
        );
      }

      let cards = bindSources(drafts, selected) as DeckCard[];
      if (includeCloze === "yes") {
        setStage(t.stageDrafting);
        setProgress(93);
        setDetail(t.stageDrafting);
        const clozes: Flashcard[] = [];
        const clozeTarget = Math.max(2, Math.ceil(wanted / 4));
        for (const passage of selected) {
          if (clozes.length >= clozeTarget) break;
          for (const sentence of splitSentences(passage.text)) {
            const card = clozeFromSentence(sentence);
            if (card) {
              clozes.push(card);
              break;
            }
          }
        }
        cards = [...cards, ...clozes];
      }

      const filtered =
        cardType === "qa"
          ? cards.filter((c) => c.type !== "term")
          : cardType === "terms"
            ? cards.filter((c) => c.type !== "qa")
            : cards;
      const finalBase = filtered.length >= Math.min(3, cards.length) ? filtered : cards;
      const finalCards = dedupeCards(finalBase).slice(0, wanted) as DeckCard[];
      if (!finalCards.length) {
        fail("errorCardCountZero", fill(t.errorCardCountZero, { count: String(wanted) }));
        return;
      }

      if (failed.length) warnings.push(fill(t.errorChunkFailed, { count: String(failed.length) }));
      setWarnings(warnings);
      setFailedList(failed);
      setDeck({
        name: deckName,
        from: fileUsed ? fill(t.deckFromFile, { name: file ? file.name : "" }) : t.deckFromNotes,
        cards: finalCards,
        passages,
      });
      setProgress(100);
      workingRef.current = false;
      setPhase("result");
    } catch (err) {
      if (token.cancelled) {
        stop();
        return;
      }
      fail("errorRunFailed", t.errorRunFailed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardType, cardCount, includeCloze, t, showToast]);

  const retryFailed = useCallback(async () => {
    const current = deck;
    if (!current || failedList.length === 0 || !generatorCache) return;
    workingRef.current = true;
    setPhase("working");
    setStage(t.stageDrafting);
    setDetail(t.stageDrafting);
    const drafts: (Flashcard & { passageIndex: number })[] = [];
    for (let i = 0; i < failedList.length; i += 2) {
      const batch = failedList.slice(i, i + 2);
      try {
        const { system, user } = buildCardPrompt(batch, 2);
        const output = await generatorCache(
          [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          { max_new_tokens: 280, do_sample: false },
        );
        const parsed = parseModelCards(assistantText(output));
        for (const draft of parsed) {
          const local = Math.max(0, Math.min(draft.passageIndex, batch.length - 1));
          drafts.push({ ...draft, passageIndex: i + local });
        }
      } catch {
        // These passages stay out; the visitor sees the deck without them.
      }
    }
    const fresh = bindSources(drafts, failedList) as DeckCard[];
    const merged = dedupeCards([...current.cards, ...fresh]) as DeckCard[];
    setDeck({ ...current, cards: merged });
    setFailedList([]);
    setWarnings((list) => list.filter((w) => !w.startsWith(t.errorChunkFailed.split("{")[0])));
    workingRef.current = false;
    setPhase("result");
  }, [deck, failedList, t]);

  // ---- deck operations ----

  const updateCard = (index: number, field: "front" | "back", value: string) => {
    editedCountRef.current += 1;
    setDeck((d) => (d ? { ...d, cards: d.cards.map((c, i) => (i === index ? { ...c, [field]: value } : c)) } : d));
  };

  const deleteCard = (index: number) =>
    setDeck((d) => {
      if (!d) return d;
      setUndoCards([d.cards[index]]);
      setUndoIndex([index]);
      return { ...d, cards: d.cards.filter((_, i) => i !== index) };
    });

  const undoDelete = () =>
    setDeck((d) => {
      if (!d || !undoCards.length) return d;
      const next = [...d.cards];
      const at = Math.min(undoIndex[0] ?? 0, next.length);
      next.splice(at, 0, ...undoCards);
      setUndoCards([]);
      setUndoIndex([]);
      showToast(t.undoDone);
      return { ...d, cards: next };
    });

  const moveCard = (index: number, delta: number) =>
    setDeck((d) => {
      if (!d) return d;
      const to = index + delta;
      if (to < 0 || to >= d.cards.length) return d;
      const next = [...d.cards];
      const [moved] = next.splice(index, 1);
      next.splice(to, 0, moved);
      return { ...d, cards: next };
    });

  const addCard = () => {
    const card: DeckCard = { id: `manual-${Date.now()}`, type: "qa", front: t.newCardPlaceholder, back: "", source: "" };
    setDeck((d) => (d ? { ...d, cards: [card, ...d.cards] } : d));
    setEditingKey(card.id);
  };

  const persistDecks = (decks: SavedDeck[]) => {
    try {
      window.localStorage.setItem(DECKS_KEY, JSON.stringify(decks));
    } catch {
      // Storage unavailable.
    }
  };

  const saveDeck = () => {
    if (!deck) return;
    const entry: SavedDeck = {
      id: `d${Date.now()}`,
      name: deck.name || t.defaultDeckName,
      createdAt: new Date().toISOString(),
      cards: deck.cards,
    };
    const next = [entry, ...savedDecks].slice(0, 12);
    setSavedDecks(next);
    persistDecks(next);
    showToast(t.deckSaved);
  };

  const loadDeckById = (id: string) => {
    const found = savedDecks.find((d) => d.id === id);
    if (!found) return;
    setDeck({ name: found.name, from: t.myDecks, cards: found.cards, passages: [] });
    setWarnings([]);
    setFailedList([]);
    setConfirmed(false);
    setPhase("result");
    setShowDecks(false);
    showToast(t.deckLoaded);
  };

  const deleteDeckById = (id: string) => {
    const next = savedDecks.filter((d) => d.id !== id);
    setSavedDecks(next);
    persistDecks(next);
    showToast(t.deckDeleted);
  };

  const mergeSelected = () => {
    const chosen = savedDecks.filter((d) => mergeIds.includes(d.id));
    if (chosen.length < 2) {
      showToast(t.mergeSelectHint);
      return;
    }
    const mergedCards = dedupeCards(chosen.flatMap((d) => d.cards)) as DeckCard[];
    const entry: SavedDeck = {
      id: `m${Date.now()}`,
      name: t.mergeName,
      createdAt: new Date().toISOString(),
      cards: mergedCards,
    };
    const next = [entry, ...savedDecks]; // originals kept: the merge is a new deck
    setSavedDecks(next);
    persistDecks(next);
    setMergeIds([]);
    setUndoMergeId(entry.id);
    showToast(t.mergeDone);
  };

  const undoMerge = () => {
    if (!undoMergeId) return;
    const next = savedDecks.filter((d) => d.id !== undoMergeId);
    setSavedDecks(next);
    persistDecks(next);
    setUndoMergeId(null);
  };

  const clearDecks = () => {
    if (!window.confirm(t.clearDecksConfirm)) return;
    setSavedDecks([]);
    persistDecks([]);
    setUndoMergeId(null);
    setShowDecks(false);
  };

  const confirmDeck = () => {
    track("deck_confirmed", {
      deck_id: deckId(),
      card_count: deck?.cards.length ?? 0,
      edited_card_count: Math.min(editedCountRef.current, deck?.cards.length ?? 0),
    });
    setConfirmed(true);
    showToast(t.confirmedDeck);
  };

  const discardDeck = () => {
    setDeck(null);
    setWarnings([]);
    setFailedList([]);
    setConfirmed(false);
    setPhase("idle");
  };

  // ---- exports ----

  const downloadText = (suffix: string, mime: string, text: string) => {
    const name = `${fileStem(deck?.name || t.defaultDeckName)}-flashcards${suffix}`;
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast(`${t.downloadStarted} · ${name}`);
  };

  const printDeck = () => {
    if (!deck) return;
    trackSeen("print", { deck_id: deckId(), card_count: deck.cards.length });
    const w = window.open("", "_blank", "width=820,height=960");
    if (!w) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch] ?? ch);
    const cards = deck.cards
      .map(
        (c) =>
          `<article class="pcard"><p class="pf">${esc(c.front)}</p><p class="pb">${esc(c.back)}</p><p class="ps">${esc(c.source)}</p></article>`,
      )
      .join("");
    w.document.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>${esc(deck.name)} — flashcards</title><style>body{font-family:Arial,sans-serif;margin:24px;color:#111}h1{font-size:20px}.sheet{display:grid;grid-template-columns:1fr 1fr;gap:10px}.pcard{border:1.5px solid #333;border-radius:8px;padding:12px;break-inside:avoid}.pf{font-weight:700;margin:0 0 8px}.pb{margin:0 0 8px}.ps{font-size:11px;color:#555;margin:0}@page{margin:14mm}</style></head><body><h1>${esc(deck.name)}</h1><div class="sheet">${cards}</div></body></html>`,
    );
    w.document.close();
    w.focus();
    w.print();
    showToast(`${t.downloadStarted} · ${t.exportPrint}`);
  };

  // ---- study mode ----

  const studyCard = study.open && deck ? deck.cards[study.order[study.position]] : null;

  const openStudy = () => {
    if (!deck) return;
    trackSeen("study_start", { deck_id: deckId(), card_count: deck.cards.length });
    const order = deck.cards.map((_, i) => i).sort(() => Math.random() - 0.5);
    setStudy({ open: true, order, position: 0, flipped: false });
  };
  const flipStudy = () => setStudy((s) => ({ ...s, flipped: !s.flipped }));
  const stepStudy = (delta: number) =>
    setStudy((s) => {
      if (!deck) return s;
      const n = deck.cards.length;
      const position = (s.position + delta + n) % n;
      return { ...s, position, flipped: false };
    });
  const shuffleStudy = () => openStudy();

  // The upgrade-offer moments report upgrade_offer_shown while the offer line
  // is actually on screen (owner-accounts.md), once per visit per moment.
  useEffect(() => {
    if (phase === "working" && !waitDismissed) reportUpgradeOffer("wait");
  }, [phase, waitDismissed]);
  useEffect(() => {
    if (phase === "result") reportUpgradeOffer("result");
  }, [phase]);

  // ---- render ----

  return (
    <section
      id="tool"
      className="workbench"
      data-capability="flashcard-maker"
      data-operation="tool-spec"
      data-state={phase}
      {...(errorReason ? { "data-error-reason": errorReason } : {})}
    >
      <form
        noValidate
        aria-busy={phase === "working" ? "true" : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          void run();
        }}
      >
        <div className="wb-grid">
          <div className="field wb-notes">
            <label htmlFor="fmk-notes">{t.sourceNotesLabel}</label>
            <textarea
              id="fmk-notes"
              className="textarea"
              data-tool-input="source-notes"
              ref={notesRef}
              defaultValue={EXAMPLE_NOTES}
              placeholder={t.sourceNotesPlaceholder}
              rows={7}
              onChange={(event) => setNotesLen(event.target.value.trim().length)}
            />
            <div className="wb-notes-actions">
              <button
                type="button"
                className="btn-quiet"
                data-shipsite-example="default-notes"
                data-shipsite-example-credit={t.exampleCredit}
                title={t.exampleCredit}
                onClick={() => {
                  if (notesRef.current) notesRef.current.value = EXAMPLE_NOTES;
                  setNotesLen(EXAMPLE_NOTES.length);
                }}
              >
                {t.restoreExample}
              </button>
              <button
                type="button"
                className="btn-quiet"
                onClick={() => {
                  if (notesRef.current) notesRef.current.value = "";
                  setNotesLen(0);
                }}
              >
                {t.clearNotes}
              </button>
            </div>
          </div>

          <div className="wb-side">
            <div
              className={"filezone" + (dragOver ? " is-drag" : "")}
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragOver(false);
                const files = event.dataTransfer.files;
                if (fileRef.current && files.length) {
                  fileRef.current.files = files;
                  const f = files[0];
                  setFileMeta({ name: f.name, size: f.size });
                }
              }}
            >
              <p className="filezone-title">{t.sourceFileLabel}</p>
              <input
                ref={fileRef}
                id="fmk-file"
                type="file"
                data-tool-input="source-file"
                accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                className="visually-hidden-input"
                aria-hidden="true"
                tabIndex={-1}
                onChange={(event) => {
                  const f = event.target.files?.[0];
                  if (f) setFileMeta({ name: f.name, size: f.size });
                }}
              />
              <button type="button" className="btn btn-ink" onClick={() => fileRef.current?.click()}>
                {t.sourceFileChoose}
              </button>
              {fileMeta ? (
                <p className="file-name">
                  {fileMeta.name} · {formatBytes(fileMeta.size)}{" "}
                  <button
                    type="button"
                    className="btn-quiet"
                    onClick={() => {
                      if (fileRef.current) fileRef.current.value = "";
                      setFileMeta(null);
                    }}
                  >
                    {t.sourceFileRemove}
                  </button>
                </p>
              ) : (
                <p className="filezone-hint">{t.sourceFileHint}</p>
              )}
              {readingFile ? (
                <p className="filezone-hint" role="status">
                  {t.sourceFileActive}
                </p>
              ) : null}
            </div>

            <div className="wb-settings">
              <div className="field">
                <label htmlFor="fmk-type">{t.cardTypeLabel}</label>
                <select
                  id="fmk-type"
                  className="select"
                  data-tool-input="card-type"
                  value={cardType}
                  onChange={(event) => setCardType(event.target.value)}
                >
                  <option value="mixed">{t.cardTypeMixed}</option>
                  <option value="qa">{t.cardTypeQa}</option>
                  <option value="terms">{t.cardTypeTerms}</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="fmk-count">{t.cardCountLabel}</label>
                <select
                  id="fmk-count"
                  className="select"
                  data-tool-input="card-count"
                  value={cardCount}
                  onChange={(event) => setCardCount(event.target.value)}
                >
                  <option value="auto">{t.cardCountAuto}</option>
                  <option value="10">10</option>
                  <option value="20">20</option>
                  <option value="30">30</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="fmk-cloze">{t.clozeLabel}</label>
                <select
                  id="fmk-cloze"
                  className="select"
                  data-tool-input="include-cloze"
                  value={includeCloze}
                  onChange={(event) => setIncludeCloze(event.target.value)}
                >
                  <option value="no">{t.clozeNo}</option>
                  <option value="yes">{t.clozeYes}</option>
                </select>
              </div>
            </div>

            <p className="wb-privacy">{t.privacyLine}</p>
          </div>
        </div>

        <div className="capability-actions">
          <button
            type="submit"
            className="btn btn-primary btn-lg primary"
            data-jtbd-action="make-deck"
            aria-disabled={!hasMaterial || phase === "working" ? "true" : undefined}
          >
            {phase === "working" ? t.startWorking : hasMaterial ? t.startReady : t.startNotReady}
          </button>
        </div>

        {phase === "working" ? (
          <div className="tool-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label={stage}>
            <div className="tool-progress-head">
              <strong>{stage}</strong>
              <span>{progress}%</span>
            </div>
            <div className="tool-progress-track">
              <div className="tool-progress-fill" style={{ width: `${progress}%` }} />
            </div>
            <p className="tool-progress-detail" aria-live="polite">
              {detail} · {elapsed}s
            </p>
            <div className="tool-progress-foot">
              {!waitDismissed ? (
                <p className="wait-offer">
                  <span>{t.waitOfferLine}</span> <a href="/pricing/">{t.waitOfferCta}</a>{" "}
                  <button type="button" className="btn-quiet" onClick={() => setWaitDismissed(true)}>
                    {t.waitOfferDismiss}
                  </button>
                </p>
              ) : null}
              <button type="button" className="btn-quiet" onClick={() => cancelRef.current = true}>
                {t.cancelRun}
              </button>
            </div>
          </div>
        ) : null}
      </form>

      {phase === "result" && deck ? (
        <p className="wb-notes-hint">{t.notesKeptLine}</p>
      ) : null}

      <div className="deck-output" data-tool-output data-state={phase}>
        {phase === "error" && errorText ? <p className="tool-error" role="alert">{errorText}</p> : null}

        {phase === "result" && deck ? (
          <div className="deck">
            {!confirmed ? (
              <div className="deck-head">
                <div>
                  <h3>{t.deckReadyTitle}</h3>
                  <p className="deck-meta">
                    {fill(t.deckCardsCount, { count: String(deck.cards.length) })} · {deck.from}
                  </p>
                </div>
                <div className="deck-head-actions">
                  <button type="button" className="btn btn-ink" onClick={confirmDeck}>
                    {t.confirmDeck}
                  </button>
                  <button type="button" className="btn-quiet" onClick={discardDeck}>
                    {t.discardDeck}
                  </button>
                </div>
              </div>
            ) : null}

            {warnings.map((w, i) => (
              <p className="deck-warning" key={i}>
                {w}
              </p>
            ))}
            {failedList.length > 0 ? (
              <button type="button" className="btn-quiet" onClick={() => void retryFailed()}>
                {t.retryFailed}
              </button>
            ) : null}

            <p className="deck-offer-line">
              {t.offerResultLine} <a href="/pricing/">{t.waitOfferCta}</a>
            </p>

            <div className="deck-actions-row deck-top-row">
              <button type="button" className="btn btn-primary" onClick={openStudy}>
                {t.studyOpen}
              </button>
            </div>

            {study.open && studyCard ? (
              <div className="study" role="group" aria-label={t.studyOpen}>
                <div className="study-card">
                  <p className="study-card-front">{studyCard.front}</p>
                  {study.flipped ? <p className="study-card-back">{studyCard.back}</p> : null}
                </div>
                <p className="deck-meta">
                  {fill(t.studyPosition, { current: String(study.position + 1), total: String(deck.cards.length) })}
                </p>
                <div className="study-controls">
                  <button type="button" className="btn btn-ink" onClick={flipStudy}>
                    {study.flipped ? t.studyShowQuestion : t.studyShowAnswer}
                  </button>
                  <button type="button" className="btn btn-ink" onClick={() => stepStudy(-1)}>
                    {t.studyPrev}
                  </button>
                  <button type="button" className="btn btn-ink" onClick={() => stepStudy(1)}>
                    {t.studyNext}
                  </button>
                  <button type="button" className="btn-quiet" onClick={shuffleStudy}>
                    {t.studyShuffle}
                  </button>
                  <button type="button" className="btn-quiet" onClick={() => setStudy((s) => ({ ...s, position: 0, flipped: false }))}>
                    {t.studyRestart}
                  </button>
                  <button type="button" className="btn-quiet" onClick={() => setStudy((s) => ({ ...s, open: false }))}>
                    {t.studyExit}
                  </button>
                </div>
              </div>
            ) : null}

            <div className="deck-export">
              <div className="deck-name-field">
                <label className="field deck-name-input" htmlFor="fmk-deck-name">
                  <span>{t.deckNameLabel}</span>
                  <input
                    id="fmk-deck-name"
                    className="input"
                    value={deck.name}
                    onChange={(event) => setDeck((d) => (d ? { ...d, name: event.target.value } : d))}
                  />
                </label>
                <button type="button" className="btn btn-ink" onClick={saveDeck}>
                  {t.saveDeck}
                </button>
                <button type="button" className="btn-quiet" onClick={() => setShowDecks((v) => !v)}>
                  {t.myDecks}
                </button>
              </div>

              <div className="export-row">
                <div className="export-item">
                  <button type="button" className="btn btn-ink" onClick={() => downloadText(".csv", "text/csv;charset=utf-8", toCsv(deck.cards))}>
                    {t.exportCsv}
                  </button>
                  <p className="export-hint">{t.exportCsvHint}</p>
                </div>
                <div className="export-item">
                  <button type="button" className="btn btn-ink" onClick={() => downloadText(".tsv", "text/tab-separated-values;charset=utf-8", toTsv(deck.cards))}>
                    {t.exportTsv}
                  </button>
                  <p className="export-hint">{t.exportTsvHint}</p>
                </div>
                <div className="export-item">
                  <button type="button" className="btn btn-ink" onClick={() => downloadText(".json", "application/json;charset=utf-8", toJson(deck.cards, deck.name || t.defaultDeckName))}>
                    {t.exportJson}
                  </button>
                  <p className="export-hint">{t.exportJsonHint}</p>
                </div>
                <div className="export-item">
                  <button type="button" className="btn btn-ink" onClick={printDeck}>
                    {t.exportPrint}
                  </button>
                  <p className="export-hint">{t.exportPrintHint}</p>
                </div>
              </div>

              <div className="deck-actions-row">
                <button type="button" className="btn btn-primary" onClick={() => void run()}>
                  {t.regenerateDeck}
                </button>
                <button
                  type="button"
                  className="btn-quiet"
                  onClick={() => {
                    void navigator.clipboard?.writeText(toJson(deck.cards, deck.name || t.defaultDeckName)).then(
                      () => showToast(t.copied),
                      () => showToast(t.copyDeckJson),
                    );
                  }}
                >
                  {t.copyDeckJson}
                </button>
                <button type="button" className="btn-quiet" onClick={addCard}>
                  {t.addCard}
                </button>
                {undoCards.length > 0 ? (
                  <button type="button" className="btn-quiet" onClick={undoDelete}>
                    {t.undoAction}
                  </button>
                ) : null}
                {showDecks && savedDecks.length === 0 ? <span className="deck-meta">{t.myDecksEmpty}</span> : null}
              </div>

              {showDecks && savedDecks.length > 0 ? (
                <div className="saved-decks">
                  <p className="deck-meta">{t.mergeSelectHint}</p>
                  <ul className="saved-deck-list">
                    {savedDecks.map((d) => (
                      <li key={d.id}>
                        <label>
                          <input
                            type="checkbox"
                            className="deck-check"
                            checked={mergeIds.includes(d.id)}
                            onChange={(event) =>
                              setMergeIds((ids) =>
                                event.target.checked ? [...ids, d.id] : ids.filter((id) => id !== d.id),
                              )
                            }
                          />{" "}
                          {d.name} · {d.cards.length}
                        </label>
                        <span className="saved-deck-actions">
                          <button type="button" className="btn-quiet" onClick={() => loadDeckById(d.id)}>
                            {t.loadDeck}
                          </button>
                          <button type="button" className="btn-quiet" onClick={() => deleteDeckById(d.id)}>
                            {t.deleteDeck}
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="saved-decks-actions">
                    <button type="button" className="btn btn-ink" onClick={mergeSelected}>
                      {t.mergeCreate}
                    </button>
                    {undoMergeId ? (
                      <button type="button" className="btn-quiet" onClick={undoMerge}>
                        {t.undoMerge}
                      </button>
                    ) : null}
                    <button type="button" className="btn-quiet" onClick={clearDecks}>
                      {t.clearDecks}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            <ol className="deck-list">
              {deck.cards.map((card, index) => (
                <li className="deck-card card-cut" key={`${card.id}-${index}`}>
                  <div className="deck-card-top">
                    <span className="card-badge">
                      {card.type === "qa" ? t.typeQaBadge : card.type === "term" ? t.typeTermBadge : t.typeClozeBadge}
                    </span>
                    <span className="card-num">{index + 1}</span>
                  </div>
                  {editingKey === card.id ? (
                    <div className="deck-card-edit">
                      <label className="field" htmlFor={`fmk-front-${index}`}>
                        <span>{t.editFront}</span>
                        <input
                          id={`fmk-front-${index}`}
                          className="input"
                          value={card.front}
                          onChange={(event) => updateCard(index, "front", event.target.value)}
                        />
                      </label>
                      <label className="field" htmlFor={`fmk-back-${index}`}>
                        <span>{t.editBack}</span>
                        <textarea
                          id={`fmk-back-${index}`}
                          className="input"
                          rows={3}
                          value={card.back}
                          onChange={(event) => updateCard(index, "back", event.target.value)}
                        />
                      </label>
                      <button type="button" className="btn btn-ink" onClick={() => setEditingKey(null)}>
                        {t.editDone}
                      </button>
                    </div>
                  ) : (
                    <>
                      <p className="deck-card-front">{card.front}</p>
                      <p className="deck-card-back">{card.back}</p>
                    </>
                  )}
                  {card.source ? (
                    <p className="deck-card-source">
                      <strong>{t.sourceLabel}</strong> {card.source}
                      {card.page ? ` · ${fill(t.passagePageLabel, { page: String(card.page) })}` : ""}
                    </p>
                  ) : null}
                  <div className="deck-card-actions">
                    <button type="button" className="btn-quiet" onClick={() => setEditingKey(card.id)}>
                      {t.editCard}
                    </button>
                    <button type="button" className="btn-quiet" onClick={() => deleteCard(index)}>
                      {t.deleteCard}
                    </button>
                    <button type="button" className="icon-btn" aria-label={t.moveUp} onClick={() => moveCard(index, -1)}>
                      ↑
                    </button>
                    <button type="button" className="icon-btn" aria-label={t.moveDown} onClick={() => moveCard(index, 1)}>
                      ↓
                    </button>
                  </div>
                </li>
              ))}
            </ol>

            {deck.passages.length > 0 ? (
              <div className="passes">
                <p className="passes-head">{t.sourcePassages}</p>
                <ol className="passes-list">
                  {deck.passages.map((p, i) => (
                    <li className="passes-item" key={p.id}>
                      <strong>
                        {p.page ? fill(t.passagePageLabel, { page: String(p.page) }) : fill(t.passageLabel, { index: String(i + 1) })}
                      </strong>{" "}
                      {p.text}
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {toast ? (
        <p className="toast" role="status">
          {toast}
        </p>
      ) : null}
    </section>
  );
}
