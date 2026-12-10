#!/usr/bin/env node
// Engine measurements for AI Flashcard Maker: the pure flashcard engine in
// lib/flashcards.ts is the thing every visitor's deck is built from, so the
// measurements here recompute its answers independently for several inputs:
// determinism, requested-count honesty, cloze blanks that really blank,
// near-duplicate removal, and export files that parse back to the same deck.
// Runs offline (no SHIPSITE_URL needed); exits non-zero when any bound fails.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, ".cache", "engine-build");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
const tsconfigPath = path.join(root, ".cache", "engine-tsconfig.json");
fs.mkdirSync(path.dirname(tsconfigPath), { recursive: true });
fs.writeFileSync(
  tsconfigPath,
  JSON.stringify({
    compilerOptions: {
      module: "es2022",
      target: "es2022",
      moduleResolution: "bundler",
      skipLibCheck: true,
      rootDir: path.dirname(path.join(root, "lib", "flashcards.ts")),
      outDir,
    },
    files: [path.join(root, "lib", "flashcards.ts")],
  }),
);
execFileSync(
  path.join(root, "node_modules", ".bin", "tsc"),
  ["--project", tsconfigPath],
  { cwd: root, stdio: "pipe" },
);
const lib = await import(pathToFileURL(path.join(outDir, "flashcards.js")).href);

const results = [];
const measure = (name, ok, value, unit, detail) => {
  results.push({ name, ok: !!ok, value, unit, detail });
  console.log(`MEASURE ${JSON.stringify({ name, ok: !!ok, value, unit, detail })}`);
};

// ----- Real study notes (two subjects, as a student would paste) -----
const BIOLOGY = `Photosynthesis is the process by which green plants convert light energy into chemical energy. Chlorophyll inside the chloroplast absorbs light most strongly in the blue and red wavelengths, which is why leaves look green. The overall reaction consumes six molecules of carbon dioxide and six molecules of water to produce one molecule of glucose and six molecules of oxygen. Photosynthesis occurs in two stages. The light-dependent reactions take place in the thylakoid membranes and split water molecules to release oxygen as a by-product. The Calvin cycle, also called the light-independent stage, occurs in the stroma and fixes carbon dioxide into three-carbon sugars using the enzyme RuBisCO. A leaf typically contains about 500,000 chloroplasts per square millimetre. Cellular respiration is the reverse of photosynthesis in chemical terms: glucose is broken down with oxygen to release energy stored as ATP. Mitochondria are the organelles where respiration produces most of a cell's ATP. Photosynthesis and respiration together form the carbon cycle that keeps atmospheric oxygen near 21 percent.`;
const PSYCHOLOGY = `Working memory holds a small amount of information in mind for immediate use. Miller's famous estimate places its capacity at seven items, though modern studies put it closer to four chunks. The phonological loop rehearse verbal material by inner speech, while the visuospatial sketchpad holds images and spatial layouts. Baddeley added the episodic buffer in 2000 to explain how the slave systems combine with long-term memory. Spaced repetition improves retention because each review lands just as the memory trace weakens, which strengthens it more than cramming. The forgetting curve, first plotted by Ebbinghaus in 1885, shows recall falling to about 25 percent within a few days without review. Retrieval practice, meaning actively pulling an answer from memory, produces stronger learning than re-reading the same page. Interleaving different topics in one session beats blocking because the learner must choose the right strategy each time.`;
const CORPUS = `${BIOLOGY}\n\n${PSYCHOLOGY}`;

const WORDS = CORPUS.trim().split(/\s+/).filter(Boolean).length;

// 1. Determinism: the same notes must give the same deck twice, byte for byte.
function fullPipeline(text, type) {
  const passages = lib.buildPassages(text);
  const picked = lib.selectPassages(passages, 10);
  return picked.map((p) => lib.heuristicCards(p, type !== "qa")).flat();
}
const runA = fullPipeline(CORPUS, "mixed");
const runB = fullPipeline(CORPUS, "mixed");
measure("engine determinism", JSON.stringify(runA) === JSON.stringify(runB), runA.length, "cards",
  "same notes twice give identical decks");

// 2. Requested count honesty: the plan returns exactly what was asked.
const plan10 = lib.planCardCount(CORPUS, "10");
const plan30 = lib.planCardCount(CORPUS, "30");
const planAuto = lib.planCardCount(CORPUS, "auto");
measure("plan honours requested count", plan10 === 10 && plan30 === 30, plan10, "cards",
  "setting 10 -> 10, 30 -> 30");
measure("auto plan within honest bounds", planAuto >= 6 && planAuto <= 24 && planAuto >= Math.floor(WORDS / 55) - 2, planAuto, "cards",
  `auto from ${WORDS} words -> ${planAuto}, bounds 6..24`);

// 3. Cloze: the blank must really hide the fact, and the answer must exist.
const clozeNum = lib.clozeFromSentence("A leaf typically contains about 500,000 chloroplasts per square millimetre.");
const clozeProper = lib.clozeFromSentence("The Calvin cycle occurs in the stroma of the chloroplast.");
const clozeNone = lib.clozeFromSentence("This sentence has no numbers or names at all.");
const clozeOk =
  clozeNum && clozeNum.back === "500,000" && clozeNum.front.includes("______") && !clozeNum.front.includes("500,000") &&
  clozeProper && clozeProper.back === "Calvin" && clozeProper.front.includes("______") &&
  clozeNone === null;
measure("cloze blanks the fact", clozeOk, clozeNum ? clozeNum.back : "none", "",
  "number cloze hides 500,000, proper-noun cloze hides Calvin, plain sentence gives none");

// 4. Dedupe: identical and near-identical fronts collapse, distinct survive.
const dupInput = [
  { id: "a", type: "qa", front: "What is photosynthesis?", back: "Energy conversion.", source: "s1" },
  { id: "b", type: "qa", front: "what is photosynthesis?", back: "Energy conversion.", source: "s1" },
  { id: "c", type: "qa", front: "What is photosynthesis??", back: "Energy conversion.", source: "s1" },
  { id: "d", type: "term", front: "Define: chlorophyll", back: "The green pigment.", source: "s2" },
  { id: "e", type: "qa", front: "When did Ebbinghaus plot the forgetting curve?", back: "1885.", source: "s3" },
];
const deduped = lib.dedupeCards(dupInput);
const dedupeOk = deduped.length === 3 &&
  deduped.some((c) => c.id === "a") && deduped.some((c) => c.id === "d") && deduped.some((c) => c.id === "e");
measure("dedupe collapses near-duplicates", dedupeOk, deduped.length, "cards",
  "3 near-identical fronts -> 1; 2 distinct cards kept");

// 5. Exports parse back to the same deck.
const cards = deduped;
const csv = lib.toCsv(cards);
const tsv = lib.toTsv(cards);
const json = lib.toJson(cards, "Biology test deck");
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const body = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const csvRows = parseCsv(csv);
const csvOk = csv.charCodeAt(0) === 0xFEFF &&
  csvRows[0].join("|") === "Front|Back|Source|Type" &&
  csvRows.length === cards.length + 1 &&
  csvRows.slice(1).every((r, i) => r[0] === cards[i].front && r[1] === cards[i].back && r[3] === cards[i].type);
measure("CSV round-trip", csvOk, csvRows.length - 1, "rows",
  "BOM + header Front|Back|Source|Type + every card intact");

const tsvLines = tsv.split("\n");
const tsvOk = tsvLines.length === cards.length && tsvLines.every((l) => l.split("\t").length === 4) &&
  tsvLines.every((l, i) => l.split("\t")[3] === cards[i].type);
measure("TSV columns", tsvOk, tsvLines.length, "lines",
  "one line per card, exactly four tab-separated columns each");

let jsonOk = false;
try {
  const deck = JSON.parse(json);
  jsonOk = deck.name === "Biology test deck" && Array.isArray(deck.cards) && deck.cards.length === cards.length &&
    deck.cards.every((c, i) => c.front === cards[i].front && c.back === cards[i].back && c.source === cards[i].source) &&
    typeof deck.createdAt === "string" && !Number.isNaN(Date.parse(deck.createdAt));
} catch { jsonOk = false; }
measure("JSON deck round-trip", jsonOk, cards.length, "cards",
  "name, createdAt and every card survive JSON.stringify -> parse");

// 6. Model reply parsing: prose around the JSON, trailing commas, single quotes.
const messyReply = `Sure! Here are your cards:\n[{"passage":1,"type":"qa","front":"What is photosynthesis?",'back':"Light to chemical energy","source":"Photosynthesis is the process by which green plants convert light energy into chemical energy.",},\n{"front":"Define: stroma","back":"Fluid inside chloroplasts","source":"The Calvin cycle occurs in the stroma.",}]\nLet me know if you want more.`;
const parsed = lib.parseModelCards(messyReply);
const parsedEmpty = lib.parseModelCards("No JSON at all in this reply.");
const parseOk = parsed.length === 2 && parsed[0].front === "What is photosynthesis?" &&
  parsed[0].back === "Light to chemical energy" && parsedEmpty.length === 0;
measure("model reply parser", parseOk, parsed.length, "cards",
  "prose-wrapped JSON with single quotes and trailing commas -> 2 clean cards; no JSON -> 0");

// 7. bindSources: every card quotes an exact sentence from its passage.
const passages = lib.buildPassages(CORPUS);
const drafts = parsed.map((d, i) => ({ ...d, passageIndex: Math.min(i, passages.length - 1) }));
const bound = lib.bindSources(drafts, passages);
const allSourcesQuoted = bound.length > 0 &&
  bound.every((c) => passages.some((p) => lib.splitSentences(p.text).includes(c.source)));
measure("sources are exact quotes", allSourcesQuoted, bound.length, "cards",
  "every bound card's source is an exact sentence of its passage");

// 8. selectPassages spreads across the whole source, not just the top.
const manyPassages = lib.buildPassages(CORPUS.repeat(6));
const spread = lib.selectPassages(manyPassages, 10);
const first = spread[0]?.index ?? -1;
const last = spread[spread.length - 1]?.index ?? -1;
const zoneSize = Math.ceil(manyPassages.length / 6);
const spreadOk = spread.length === 10 && last > first &&
  first <= zoneSize - 1 && last >= manyPassages.length - zoneSize;
measure("passage selection spreads", spreadOk, `${first}..${last}`, "indices",
  `10 picked from ${manyPassages.length} passages, first ${first}, last ${last} of ${manyPassages.length - 1}`);

// 9. fileStem: deck file names carry the deck name.
const stemOk = lib.fileStem("Photosynthesis Study Notes.txt") === "Photosynthesis Study Notes" &&
  lib.fileStem("weird/name!.pdf") === "weird name" && lib.fileStem(".csv") === "deck";
measure("file names from deck names", stemOk, "", "", "stem strips extensions and unsafe characters, falls back to deck");

const failed = results.filter((r) => !r.ok);
console.log(`MEASURE engine summary: ${results.length - failed.length}/${results.length} within bounds`);
process.exit(failed.length ? 1 : 0);
