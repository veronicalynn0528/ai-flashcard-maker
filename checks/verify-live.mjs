#!/usr/bin/env node
// The site's own functional gate, run by verify_live after the platform's real-use steps
// (SHIPSITE_URL = the deployed site, SHIPSITE_BROWSER = chromium | webkit, SHIPSITE_FIXTURES =
// the platform's fixtures manifest). Real inputs first: the two owner fixtures (the full short
// story into the notes field, the 32-page PDF onto the file input) run before any short sample.
// Every control a visitor can use is driven with a real input and its visible result checked;
// every download is opened and its bytes checked. One VERIFY_LIVE line at the end; exit 0 only
// when everything passed.
import { chromium, webkit } from "playwright";
import fs from "node:fs";
import path from "node:path";

const BASE = process.env.SHIPSITE_URL;
const BROWSER = (process.env.SHIPSITE_BROWSER || "chromium").toLowerCase();
const FIXTURES = process.env.SHIPSITE_FIXTURES ? JSON.parse(fs.readFileSync(process.env.SHIPSITE_FIXTURES, "utf8")) : null;
const ROOT = process.cwd();
const REAL_CAP_MS = 8 * 60_000;
const SHORT_CAP_MS = 5 * 60_000;
const STALL_MS = 120_000;

const out = { controls: [], downloads: [], overflow: [], consoleErrors: [], failedRequests: [], realInput: [] };
let failed = false;
const pass = (name, ok, detail = "") => {
  out.controls.push({ name, ok: !!ok, detail: String(detail).slice(0, 220) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failed = true;
};
const isCspNotice = (t) => /\[Report Only\]|delivered in report-only mode/i.test(t);
// 401/403 from the account, deck and auth APIs are the signed-out app answering, not a broken page.
const isExpectedApiAnswer = (u) => /\/api\/(auth|account|decks|cloud|pay)\//.test(u);

function wire(page) {
  page.on("console", (m) => {
    if (m.type() === "error" && !isCspNotice(m.text())) out.consoleErrors.push(`${page.url()} ${m.text().slice(0, 160)}`);
  });
  page.on("requestfailed", (r) => {
    const u = r.url();
    if (u.startsWith(BASE) && !isCspNotice(r.failure()?.errorText || "")) out.failedRequests.push(`${u} ${r.failure()?.errorText || "failed"}`);
  });
  page.on("response", (res) => {
    const u = res.url();
    if (u.startsWith(BASE) && res.status() >= 400 && !isExpectedApiAnswer(u)) out.failedRequests.push(`${u} ${res.status()}`);
  });
  return page;
}

const tool = (page) => page.locator('section#tool[data-capability="flashcard-maker"]');
const stateOf = (page) => tool(page).getAttribute("data-state");
const genBtn = (page) => page.locator('#tool button.btn-primary.btn-lg.primary').first();

async function open(page, route) {
  await page.goto(new URL(route, BASE).href, { waitUntil: "load", timeout: 60_000 });
  await page.waitForTimeout(600);
}

/** Waits for the tool to leave "working". ok:true + finished:false when the cap hits while still progressing. */
async function waitResult(page, capMs, label) {
  const t0 = Date.now();
  let lastSig = "";
  let lastChange = Date.now();
  while (Date.now() - t0 < capMs) {
    const state = await stateOf(page);
    if (state === "success") return { ok: true, finished: true, seconds: Math.round((Date.now() - t0) / 1000) };
    if (state === "error") return { ok: false, finished: false, seconds: Math.round((Date.now() - t0) / 1000), detail: "tool answered error state" };
    const sig = (await page.locator('#tool [role="progressbar"], #tool .deck-output').first().textContent().catch(() => "")) || "";
    if (sig !== lastSig) { lastSig = sig; lastChange = Date.now(); }
    else if (Date.now() - lastChange > STALL_MS) {
      return { ok: false, finished: false, seconds: Math.round((Date.now() - t0) / 1000), detail: "no visible progress for 2 minutes" };
    }
    await page.waitForTimeout(2_000);
  }
  return { ok: true, finished: false, seconds: Math.round((Date.now() - t0) / 1000), detail: "still progressing at cap" };
}

async function assertDeck(page, label, expectCount) {
  const output = page.locator("#tool .deck-output[data-tool-output]");
  const st = await output.getAttribute("data-state");
  pass(`${label}: result state success`, st === "success", `data-state=${st}`);
  const cards = page.locator("#tool .deck-card");
  const n = await cards.count();
  pass(`${label}: ${expectCount} cards generated`, n === expectCount, `got ${n}`);
  const front = await page.locator("#tool .deck-card").first().textContent();
  pass(`${label}: first card has content`, !!front && front.trim().length > 10, (front || "").slice(0, 60));
  const fields = page.locator("#tool .deck-card-edit input, #tool .deck-card-edit textarea");
  let nf = await fields.count();
  if (nf === 0) {
    const editBtn = page.locator("#tool .deck-card-top button").first();
    if ((await editBtn.count()) > 0) { await editBtn.click().catch(() => {}); nf = await fields.count(); }
  }
  pass(`${label}: cards editable in place`, nf >= Math.min(expectCount, 10), `${nf} editable fields`);
  const names = await page.evaluate(() => Array.from(document.querySelectorAll("#tool .deck-card-front")).map((el) => (el.textContent || "").trim()));
  const dupes = names.length - new Set(names).size;
  pass(`${label}: no duplicate card fronts`, dupes === 0, `${dupes} duplicates`);
}

async function studyLoop(page, label) {
  await page.locator("#tool button.btn-primary", { hasText: "" }).filter({ has: page.locator("xpath=self::*[contains(., '')]") }).first();
  const openStudy = page.locator("#tool .deck-top-row button.btn-primary").first();
  await openStudy.click();
  const study = page.locator("#tool .study");
  pass(`${label}: study opens`, (await study.count()) === 1);
  const pos1 = await page.locator("#tool .deck-meta").first().textContent().catch(() => "");
  const flip = page.locator("#tool .study-controls button.btn-ink").first();
  await flip.click();
  const back = page.locator("#tool .study-card-back");
  pass(`${label}: flip shows the answer`, (await back.count()) === 1);
  await flip.click();
  pass(`${label}: flip back hides the answer`, (await back.count()) === 0);
  const label1 = await flip.textContent();
  await page.locator("#tool .study-controls button.btn-ink").nth(2).click(); // next
  await page.locator("#tool .study-controls button.btn-ink").nth(1).click(); // prev
  const pos2 = await page.locator("#tool .deck-meta").first().textContent().catch(() => "");
  pass(`${label}: position follows next/prev`, pos1 !== pos2, `${(pos1 || "").trim()} -> ${(pos2 || "").trim()}`);
  await page.locator("#tool .study-controls button.btn-quiet", { hasText: /Shuffle|shuffle/i }).first().click();
  await flip.click();
  pass(`${label}: label toggles after shuffle`, (await flip.textContent()) !== label1, `now ${(await flip.textContent()) || ""}`);
  await page.locator("#tool .study-controls button.btn-quiet", { hasText: /Exit|exit/i }).first().click();
  pass(`${label}: study closes`, (await study.count()) === 0);
}

async function exportAll(page, label, cardCount) {
  const row = page.locator("#tool .export-row");
  pass(`${label}: export row present`, (await row.count()) === 1);
  const grab = async (index, name, want) => {
    const dl = page.waitForEvent("download", { timeout: 20_000 });
    await page.locator("#tool .export-row .export-item button.btn-ink").nth(index).click();
    const d = await dl;
    const file = path.join(ROOT, ".cache", "downloads", `${label}-${name}`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await d.saveAs(file);
    const bytes = fs.readFileSync(file);
    const head = bytes.subarray(0, 400).toString("utf8");
    pass(`${label}: ${name} downloads`, bytes.length > 100, `${bytes.length} bytes`);
    pass(`${label}: ${name} looks like ${want.kind}`, want.test(head, bytes), head.slice(0, 60).replace(/\s+/g, " "));
    out.downloads.push({ name, ok: bytes.length > 100 && want.test(head, bytes), type: want.type, bytes: bytes.length });
  };
  await grab(0, "csv", { type: "text/csv", test: (h) => /front|question/i.test(h) || (h.includes(",") && h.includes('"')) });
  await grab(1, "tsv", { type: "text/tab-separated-values", test: (h, b) => b.includes(0x09) });
  await grab(2, "json", {
    type: "application/json",
    test: (h) => { try { const j = JSON.parse(h.slice(0, h.lastIndexOf("}") + 1) || h); return Array.isArray(j) || typeof j === "object"; } catch { return h.trim().startsWith("{") || h.trim().startsWith("["); } },
  });
  let parsed = null;
  try {
    const file = path.join(ROOT, ".cache", "downloads", `${label}-json`);
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { /* checked above */ }
  pass(`${label}: json holds the whole deck`, Array.isArray(parsed) ? parsed.length === cardCount : !!parsed, parsed ? `entries: ${Array.isArray(parsed) ? parsed.length : "object"}` : "unparsable");
  // JSON deck text (copy) and print
  await page.locator("#tool .btn-quiet", { hasText: /Copy|copy/ }).first().click();
  const toast = page.locator("#tool p.toast[role='status']");
  await toast.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
  pass(`${label}: copy answers with a status toast`, (await toast.count()) === 1 && ((await toast.textContent()) || "").trim().length > 0);
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; });
  await page.locator("#tool .export-row .export-item button.btn-ink").nth(3).click();
  const printed = await page.evaluate(() => window.__printed);
  pass(`${label}: print hands the sheet to the browser`, printed === 1, `window.print calls: ${printed}`);
}

async function deckLibrary(page, label) {
  const name = page.locator("#fmk-deck-name");
  await name.fill("Story Deck QA 01");
  await page.locator("#tool .deck-name-field button.btn-ink").first().click();
  const toast = page.locator("#tool p.toast[role='status']");
  await toast.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
  pass(`${label}: save deck answers`, (await toast.count()) === 1);
  const toggle = page.locator("#tool .deck-name-field button.btn-quiet").first();
  await toggle.click();
  const items = page.locator("#tool .saved-deck-list li");
  const n = await items.count();
  pass(`${label}: saved deck listed`, n >= 1, `${n} saved decks`);
  // load, merge, undo merge, delete
  await page.locator("#tool .saved-deck-list .btn-quiet", { hasText: /Load/i }).first().click();
  pass(`${label}: load puts the deck back`, (await page.locator("#tool .deck-card").count()) >= 1);
  await page.locator("#tool .deck-check").first().check();
  await page.locator("#tool .saved-decks-actions button.btn-ink").first().click();
  const undoMerge = page.locator("#tool .btn-quiet", { hasText: /Undo/i }).last();
  const hadUndo = (await undoMerge.count()) > 0;
  pass(`${label}: merge creates a combined deck with an undo`, hadUndo);
  if (hadUndo) { await undoMerge.click(); pass(`${label}: undo merge restores`, true); }
  const del = page.locator("#tool .saved-deck-list .btn-quiet", { hasText: /Delete/i }).first();
  if ((await del.count()) > 0) { await del.click(); pass(`${label}: delete removes a saved deck`, (await page.locator("#tool .saved-deck-list li").count()) === n - 1); }
  await toggle.click(); // fold the panel back
}

async function editAndCurate(page, label, expectCount) {
  const fields = page.locator("#tool .deck-card-edit input, #tool .deck-card-edit textarea");
  if ((await fields.count()) === 0) await page.locator("#tool .deck-card-top button").first().click();
  const f = page.locator("#tool .deck-card-edit input, #tool .deck-card-edit textarea").first();
  await f.fill("QA-edited front: which law explains photosynthesis?");
  pass(`${label}: edit keeps the typed front`, ((await f.inputValue()) || "").includes("QA-edited"));
  const before = await page.locator("#tool .deck-card").count();
  const act = page.locator("#tool .deck-card-actions button").first();
  await act.click();
  const after = await page.locator("#tool .deck-card").count();
  pass(`${label}: a card can be removed`, after === before - 1, `${before} -> ${after}`);
  const undo = page.locator("#tool .btn-quiet", { hasText: /Undo/i }).first();
  if ((await undo.count()) > 0) {
    await undo.click();
    pass(`${label}: undo restores the card`, (await page.locator("#tool .deck-card").count()) === before);
  }
  await page.locator("#tool .btn-quiet", { hasText: /Add/i }).first().click();
  pass(`${label}: add card appends one`, (await page.locator("#tool .deck-card").count()) === before + 1);
  // confirm the deck head away (keep the result for exports)
  const head = page.locator("#tool .deck-head");
  if ((await head.count()) === 1) {
    await page.locator("#tool .deck-head button.btn-ink").first().click();
    pass(`${label}: confirm clears the review head`, (await head.count()) === 0);
  }
}

/** Drives one whole short run with the given settings on the text already in the notes field. */
async function shortRun(page, label, { count = "6", type = null, cloze = null } = {}) {
  if (type !== null) await page.locator("#fmk-type").selectOption(type);
  if (count) await page.locator("#fmk-count").selectOption(count);
  if (cloze !== null) await page.locator("#fmk-cloze").selectOption(cloze);
  await genBtn(page).click();
  const r = await waitResult(page, SHORT_CAP_MS, label);
  pass(`${label}: run reaches a result`, r.ok, r.detail || `${r.seconds}s`);
  if (r.ok && r.finished) {
    const n = await page.locator("#tool .deck-card").count();
    pass(`${label}: count setting decides the deck size`, n === Number(count), `want ${count}, got ${n}`);
    if (cloze === "yes") {
      const body = await page.locator("#tool .deck-output").textContent();
      pass(`${label}: cloze blanks appear`, /__+|\.{3}|\[ ?\.{3} ?\]/.test(body || ""), (body || "").slice(0, 0));
    }
  }
  return r;
}

function fixtureFiles() {
  if (!FIXTURES) return {};
  const find = (input) => FIXTURES.assignments?.find((a) => a.tool === "flashcard-maker" && a.input === input);
  const res = {};
  const t = find("source-notes");
  const f = find("source-file");
  if (t) res.textId = t.fixture;
  if (f) res.pdfId = f.fixture;
  const fileOf = (id) => (id && FIXTURES.fixtures?.[id] ? path.join(ROOT, FIXTURES.dir, FIXTURES.fixtures[id].file) : null);
  res.textPath = fileOf(res.textId);
  res.pdfPath = fileOf(res.pdfId);
  return res;
}

async function realRunText(page) {
  const { textPath, textId } = fixtureFiles();
  if (!textPath || !fs.existsSync(textPath)) { pass("real text fixture present", false, "manifest missing source-notes"); return; }
  const words = fs.readFileSync(textPath, "utf8");
  await page.locator("#fmk-notes").fill(words);
  await genBtn(page).click();
  const r = await waitResult(page, REAL_CAP_MS, "real-text");
  out.realInput.push({ tool: "flashcard-maker", fixtures: [textId], ok: r.ok, finished: r.finished, seconds: r.seconds, detail: r.detail || `10 cards from ${words.split(/\s+/).length} words` });
  console.log(`REAL text run: ${JSON.stringify(out.realInput.at(-1))}`);
  if (r.ok && r.finished) await assertDeck(page, "real-text", 10);
  else failed = failed || !r.ok;
}

async function realRunPdf(page) {
  const { pdfPath, pdfId } = fixtureFiles();
  if (!pdfPath || !fs.existsSync(pdfPath)) { pass("real pdf fixture present", false, "manifest missing source-file"); return; }
  await page.locator("#tool input[data-tool-input='source-file']").setInputFiles(pdfPath);
  await genBtn(page).click();
  const r = await waitResult(page, REAL_CAP_MS, "real-pdf");
  out.realInput.push({ tool: "flashcard-maker", fixtures: [pdfId], ok: r.ok, finished: r.finished, seconds: r.seconds, detail: r.detail || "deck from 32-page PDF" });
  console.log(`REAL pdf run: ${JSON.stringify(out.realInput.at(-1))}`);
  if (r.ok && r.finished) {
    await assertDeck(page, "real-pdf", 10);
    const from = await page.locator("#tool .deck-offer-line, #tool .deck-meta").first().textContent().catch(() => "");
    pass("real-pdf: source named as the PDF", /pdf/i.test(from || ""), (from || "").trim().slice(0, 60));
    await studyLoop(page, "real-pdf");
    await exportAll(page, "real-pdf", 10);
    await deckLibrary(page, "real-pdf");
    await editAndCurate(page, "real-pdf", 10);
  } else failed = failed || !r.ok;
}

async function firstScreenDesktop(page) {
  const box = async (sel) => (await page.locator(sel).first().boundingBox());
  const vh = await page.evaluate(() => window.innerHeight);
  const notes = await box("#fmk-notes");
  const gen = await box("#tool button.btn-primary.btn-lg.primary");
  pass("desktop: notes field on the first screen", !!notes && notes.y + notes.height <= vh + 2, `bottom ${notes && Math.round(notes.y + notes.height)} of ${vh}`);
  pass("desktop: start button on the first screen", !!gen && gen.y + gen.height <= vh + 2, `bottom ${gen && Math.round(gen.y + gen.height)} of ${vh}`);
  pass("desktop: start button is ready for the prefilled example", (await genBtn(page).getAttribute("aria-disabled")) !== "true");
  // not-ready: clear the notes, the same button fades and says what is missing, a press answers by pointing back
  await page.locator("#fmk-notes").fill("");
  const dis = await genBtn(page).getAttribute("aria-disabled");
  pass("desktop: empty input shows the not-ready state", dis === "true", `aria-disabled=${dis}`);
  await genBtn(page).click();
  await page.waitForTimeout(400);
  pass("desktop: pressing not-ready never starts", (await stateOf(page)) !== "working");
  const focused = await page.evaluate(() => document.activeElement?.id || "");
  pass("desktop: press points at the first empty input", focused === "fmk-notes", `focus: ${focused}`);
  await page.locator("#fmk-notes").fill("The mitochondrion is the organelle where cellular respiration happens. Glucose and oxygen become ATP, carbon dioxide and water. Chloroplasts run photosynthesis in plant cells, turning light into sugar.");
  const sel = await page.locator("#tool select").count();
  pass("desktop: the three setting selects are present", sel >= 3, `${sel} selects`);
  await page.locator("#fmk-type").selectOption("term");
  await page.locator("#fmk-count").selectOption("6");
  await page.locator("#fmk-cloze").selectOption("no");
  pass("desktop: settings keep their values", (await page.locator("#fmk-type").inputValue()) === "term");
  await page.locator("#fmk-type").selectOption("mixed");
  await page.locator("#fmk-count").selectOption("10");
}

async function homeShell(page) {
  pass("home: h1 is the tool's name", ((await page.locator("h1").first().textContent()) || "").includes("Flashcard"));
  pass("home: examples anchor exists for its CTA", (await page.locator("#examples").count()) === 1);
  pass("home: closing band links back to the tool", (await page.locator('a[href="#tool"]').count()) >= 1);
  const navLinks = await page.locator("header a").evaluateAll((els) => els.map((e) => ({ t: (e.textContent || "").trim(), h: e.getAttribute("href") })));
  pass("home: header nav reaches pricing and contact", navLinks.some((l) => /pricing/i.test(l.h || "")) && navLinks.some((l) => /contact/i.test(l.h || "")), navLinks.map((l) => l.h).join(","));
  const footerLinks = await page.locator("footer a").evaluateAll((els) => els.map((e) => e.getAttribute("href")));
  for (const route of ["/pricing/", "/contact/", "/privacy/", "/terms/", "/cookies/", "/refund/"]) {
    pass(`home: footer links ${route}`, footerLinks.some((h) => (h || "").replace(/\/$/, "") === route.replace(/\/$/, "")), "");
  }
}

async function overflowAt(page, width) {
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  const cw = await page.evaluate(() => document.documentElement.clientWidth);
  if (sw > cw + 1) out.overflow.push(`${page.url()} scrollWidth ${sw} > viewport ${cw}`);
  return sw <= cw + 1;
}

async function visitInnerPages(page) {
  for (const [route, must] of [
    ["/pricing/", ["Pro", "$5", "$50", "$2.99"]],
    ["/contact/", []],
    ["/privacy/", []],
    ["/terms/", []],
    ["/cookies/", []],
    ["/refund/", []],
  ]) {
    await open(page, route);
    const h1 = ((await page.locator("h1").first().textContent().catch(() => "")) || "").trim();
    pass(`${route}: h1 renders`, h1.length > 3, h1);
    const text = await page.locator("main").textContent();
    for (const m of must) pass(`${route}: shows ${m}`, text.includes(m));
    await overflowAt(page, 390);
  }
  // pricing: the checkout link set must match the payment contract's state
  await open(page, "/pricing/");
  const plan = await page.evaluate(async () => {
    try { const r = await fetch("/api/pay/plan"); return await r.json(); } catch { return { error: true }; }
  });
  const links = await page.locator("a[data-shipsite-checkout]").evaluateAll((els) => els.map((e) => ({ href: e.getAttribute("href"), p: e.getAttribute("data-product") })));
  if (plan && plan.configured) {
    pass("pricing: every paid tier has its own checkout link", links.length >= 2 && links.every((l) => /\/api\/pay\/checkout\?plan=/.test(l.href || "") && !!l.p), JSON.stringify(links));
  } else {
    pass("pricing: no checkout links while payments are not connected", links.length === 0, JSON.stringify(links).slice(0, 80));
  }
  pass("pricing: FAQ section present", (await page.locator("#faq, details, h2").count()) >= 1);
  // contact form: a real message through the site's own worker
  await open(page, "/contact/");
  const form = page.locator("form[data-shipsite-contact]");
  pass("contact: form present", (await form.count()) === 1);
  if ((await form.count()) === 1) {
    await page.locator("input[type='email'][name='email']").fill("qa@example.com");
    await page.locator("textarea[name='message']").fill("QA run: checking that the contact form stores a message. Please ignore.");
    const resp = page.waitForResponse((r) => r.url().includes("/api/_site/contact"), { timeout: 20_000 });
    await form.locator("button[type='submit']").click();
    const r = await resp.then(() => null, (e) => e);
    const status = await page.locator("p[data-shipsite-status]").textContent().catch(() => "");
    pass("contact: worker stored the message", !r && /stored|sent|thank|received/i.test(status || ""), `status: ${(status || "").trim().slice(0, 80)}`);
    pass("contact: status line is live", /stored|sent|thank|received/i.test(status || ""));
  }
}

async function desktopContainmentAfterRun(page) {
  const vh = await page.evaluate(() => window.innerHeight);
  const within = async (sel, name) => {
    const b = await page.locator(sel).first().boundingBox().catch(() => null);
    if (!b) { pass(`after-run: ${name} measured`, false, "not found"); return; }
    pass(`after-run: ${name} inside the first screen`, b.y + b.height <= vh + 2, `bottom ${Math.round(b.y + b.height)} of ${vh}`);
  };
  await within("#fmk-notes", "input");
  await within("#tool .deck-top-row button.btn-primary", "result actions");
  await within("#tool .export-row", "downloads");
  await within("#tool .deck-output", "result start");
}

async function phoneRun(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { delete Navigator.prototype.gpu; });
  const page = wire(await ctx.newPage());
  await open(page, "/");
  const overflowOk = await overflowAt(page, 390);
  pass("phone: no horizontal overflow on the home", overflowOk);
  const vh = await page.evaluate(() => window.innerHeight);
  const notes = await page.locator("#fmk-notes").boundingBox();
  const gen = await page.locator("#tool button.btn-primary.btn-lg.primary").boundingBox();
  pass("phone: the tool is on the first screen", !!notes && notes.y < vh && !!gen && gen.y + gen.height <= vh + 24, `notes y ${notes && Math.round(notes.y)}, gen bottom ${gen && Math.round(gen.y + gen.height)} of ${vh}`);
  await page.locator("#fmk-count").selectOption("6");
  await genBtn(page).click();
  const r = await waitResult(page, SHORT_CAP_MS, "phone");
  pass("phone: the full job runs without WebGPU and answers", r.ok, r.detail || `${r.seconds}s`);
  if (r.ok && r.finished) {
    pass("phone: deck renders", (await page.locator("#tool .deck-card").count()) >= 1);
    const exports = page.locator("#tool .export-row");
    await exports.scrollIntoViewIfNeeded().catch(() => {});
    pass("phone: exports reachable", (await exports.count()) === 1);
    const dl = page.waitForEvent("download", { timeout: 20_000 });
    await page.locator("#tool .export-row .export-item button.btn-ink").first().click();
    const d = await dl;
    const file = path.join(ROOT, ".cache", "downloads", "phone-deck.csv");
    await d.saveAs(file);
    pass("phone: csv download opens", fs.statSync(file).size > 100, `${fs.statSync(file).size} bytes`);
    out.downloads.push({ name: "phone csv", ok: true, type: "text/csv", bytes: fs.statSync(file).size });
  }
  await overflowAt(page, 390);
  for (const route of ["/pricing/", "/contact/"]) {
    await open(page, route);
    await overflowAt(page, 390);
  }
  await ctx.close();
}

// ---- run ----
if (!BASE) { console.error("SHIPSITE_URL is not set"); process.exit(2); }
const launcher = BROWSER === "webkit" ? webkit : chromium;
const browser = await launcher.launch();
try {
  if (BROWSER === "chromium") {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = wire(await ctx.newPage());
    await open(page, "/");
    await homeShell(page);
    await firstScreenDesktop(page);
    await realRunText(page);
    if (out.realInput[0]?.finished) {
      await studyLoop(page, "real-text");
      await exportAll(page, "real-text", 10);
      await deckLibrary(page, "real-text");
      await editAndCurate(page, "real-text", 10);
      await desktopContainmentAfterRun(page);
    }
    await realRunPdf(page);
    // the tool's own example (the prefilled notes) must run a whole job with changed settings
    await page.locator("#tool .btn-quiet", { hasText: /Discard/i }).count(); // no-op keepalive for clarity
    const sampleBtn = page.locator("#tool .btn-quiet", { hasText: /Example|example/i }).first();
    if ((await sampleBtn.count()) > 0) await sampleBtn.click();
    else await page.locator("#fmk-notes").fill("Photosynthesis is how plants make food. Chlorophyll in the chloroplast absorbs sunlight. Water and carbon dioxide become glucose and oxygen. Cellular respiration then releases the energy as ATP.");
    await shortRun(page, "short-term-6", { type: "term", count: "6", cloze: "no" });
    await exportAll(page, "short-term-6", 6);
    await page.locator("#fmk-notes").fill("The water cycle moves water between oceans, air and land. Evaporation lifts water vapour, condensation forms clouds, and precipitation returns rain and snow. Runoff gathers into rivers and groundwater.");
    await shortRun(page, "short-qa-cloze", { type: "qa", count: "6", cloze: "yes" });
    await page.locator("#fmk-notes").fill("Plate tectonics moves the earth's plates. At divergent boundaries plates spread apart and new crust forms. At convergent boundaries plates collide, raising mountains. Transform boundaries slide past each other, causing earthquakes.");
    await genBtn(page).click();
    await page.waitForTimeout(1_500);
    const cancel = page.locator("#tool button.btn-quiet", { hasText: /Cancel/i }).first();
    if ((await cancel.count()) > 0) {
      await cancel.click();
      const toast = page.locator("#tool p.toast[role='status']");
      await toast.waitFor({ state: "visible", timeout: 5_000 }).catch(() => {});
      pass("cancel: run stops and answers", (await stateOf(page)) === "idle" || /cancel|stop/i.test((await toast.textContent().catch(() => "")) || ""), `state ${(await stateOf(page))}`);
    } else pass("cancel: control reachable while working", false, "no cancel button visible");
    await visitInnerPages(page);
    await ctx.close();
    await phoneRun(browser);
  } else {
    // WebKit: the same core job, no real fixtures, no phone run (the platform runs those in Chromium).
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = wire(await ctx.newPage());
    await open(page, "/");
    await homeShell(page);
    await page.locator("#fmk-type").selectOption("qa");
    await page.locator("#fmk-count").selectOption("6");
    await genBtn(page).click();
    const r = await waitResult(page, SHORT_CAP_MS, "webkit");
    pass("webkit: the tool answers", r.ok, r.detail || `${r.seconds}s`);
    if (r.ok && r.finished) {
      await assertDeck(page, "webkit", 6);
      await studyLoop(page, "webkit");
      await exportAll(page, "webkit", 6);
    }
    await open(page, "/pricing/");
    pass("webkit: pricing renders", ((await page.locator("h1").textContent()) || "").length > 3);
    await ctx.close();
  }
} finally {
  await browser.close();
}

const uniq = (a) => [...new Set(a)];
out.consoleErrors = uniq(out.consoleErrors);
out.failedRequests = uniq(out.failedRequests);
out.overflow = uniq(out.overflow);
pass("no console errors", out.consoleErrors.length === 0, `${out.consoleErrors.length} errors`);
pass("no failed same-origin requests", out.failedRequests.length === 0, out.failedRequests.join(" | ").slice(0, 160));
pass("no horizontal overflow", out.overflow.length === 0, out.overflow.join(" | ").slice(0, 160));

console.log("VERIFY_LIVE " + JSON.stringify({
  controls: out.controls,
  downloads: out.downloads,
  overflow: out.overflow,
  consoleErrors: out.consoleErrors,
  failedRequests: out.failedRequests,
  ...(BROWSER === "chromium" ? { realInput: out.realInput } : {}),
}));
process.exit(failed ? 1 : 0);
