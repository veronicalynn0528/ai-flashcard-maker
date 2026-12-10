// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
// Prices, entitlement volumes and offer terms are NEVER typed here: they flow
// from the pricing contract through content/pricing.json as props, filling
// the {slots} below.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Chrome
  skipToContent: "Skip to content",
  openMenu: "Open menu",
  closeMenu: "Close menu",
  mainNavLabel: "Main",

  // Tool: source inputs
  sourceNotesLabel: "Your notes",
  sourceNotesPlaceholder: "Paste the chapter or lecture notes you want to turn into cards. Plain prose works best — headings, definitions and lists become the strongest cards.",
  sourceFileLabel: "…or use a file",
  sourceFileChoose: "Choose a file",
  sourceFileHint: "Text-based PDF, TXT or MD, up to 10 MB. Scanned pages have no text to read.",
  sourceFileActive: "Reading file",
  sourceFileRemove: "Remove file",
  notesKeptLine: "Cards will be drafted from your notes.",

  // Tool: settings
  cardTypeLabel: "Card type",
  cardTypeMixed: "Mixed",
  cardTypeQa: "Question & answer",
  cardTypeTerms: "Terms",
  cardCountLabel: "How many",
  cardCountAuto: "Auto",
  clozeLabel: "Cloze cards",
  clozeNo: "None",
  clozeYes: "Some",

  // Tool: primary action
  startReady: "Make my flashcards",
  startNotReady: "Add notes or a text-based PDF",
  startWorking: "Working…",
  cancelRun: "Cancel",

  // Tool: progress (stages name what is running now)
  stagePreparing: "Reading your source",
  stageModelDownload: "Loading the study model on this device",
  stagePdfRead: "Reading the PDF",
  stageDrafting: "Drafting cards on this device",
  stageCloze: "Adding cloze cards",
  stageDeck: "Building your deck",
  progressPercent: "{percent}%",
  progressDetailModel: "{loaded} of {total} downloaded",
  progressDetailChunks: "Passage {done} of {total}",
  progressDetailPdf: "Page {done} of {total}",
  progressElapsed: "{seconds}s elapsed",
  waitOfferLine: "Local drafting keeps your notes on this device but takes a few minutes.",
  waitOfferCta: "See the faster lane",
  waitOfferDismiss: "Not now",

  // Tool: result
  deckReadyTitle: "Your deck is ready",
  deckCardsCount: "{count} cards",
  deckFromNotes: "from your notes",
  deckFromFile: "from {name}",
  sourceLabel: "Source",
  confirmDeck: "Confirm deck",
  discardDeck: "Discard",
  regenerateDeck: "Rebuild deck",
  retryFailed: "Retry failed passages",

  // Tool: study mode
  studyOpen: "Study these cards",
  studyExit: "Exit study",
  studyFlip: "Flip card",
  studyShowAnswer: "Show answer",
  studyShowQuestion: "Show question",
  studyPosition: "Card {index} of {total}",
  studyPrev: "Previous card",
  studyNext: "Next card",
  studyRestart: "Start over",
  studyShuffle: "Shuffle",

  // Tool: editing
  editCard: "Edit card",
  editDone: "Done",
  deleteCard: "Delete card",
  editFront: "Front",
  editBack: "Back",
  addCard: "Add a card",

  // Tool: export & print
  exportLabel: "Export",
  exportCsv: "CSV",
  exportTsv: "TSV (Anki)",
  exportJson: "JSON",
  exportPrint: "Print / PDF",
  exportCsvHint: "Front, Back, Source, Type — opens in any spreadsheet",
  exportTsvHint: "UTF-8, tab-separated — imports into Anki and Quizlet",
  exportJsonHint: "The full deck, source-linked — your backup",
  exportPrintHint: "Foldable cards on Letter or A4 paper",
  downloadStarted: "Saved to your downloads",
  printHint: "Use your browser's print dialog and choose “Save as PDF”.",

  // Tool: local decks
  deckNameLabel: "Deck name",
  deckNamePlaceholder: "e.g. Bio chapter 4",
  saveDeck: "Save deck",
  deckSaved: "Saved on this device",
  myDecks: "My decks",
  myDecksEmpty: "Decks you save are kept in this browser.",
  mergeDecks: "Merge decks",
  mergeSelectHint: "Pick two or more decks to review together. Originals stay untouched.",
  mergeCreate: "Create merged deck",
  clearDecks: "Clear all saved decks",
  clearDecksConfirm: "Delete every saved deck from this browser? This cannot be undone.",
  deckDeleted: "Deck deleted",
  deleteDeck: "Delete deck",

  // Tool: errors
  errorMaterialRequired: "Add notes or a text-based PDF and try again.",
  errorFileUnsupported: "That file type isn't supported. Use a text-based PDF, TXT or MD file.",
  errorFileTooLarge: "That file is over 10 MB. Trim it or pick a smaller one — your notes are kept.",
  errorPdfNoText: "This PDF has no readable text — it may be scanned or damaged.",
  errorPdfNoTextWithNotes: "Cards were drafted from your notes instead.",
  errorModelUnavailable: "The on-device study model couldn't load in this browser.",
  errorModelFallback: "Cards were drafted with the built-in extractor instead — check the source lines.",
  errorRunFailed: "Something went wrong while building your deck. Your notes are kept — try again.",
  errorChunkFailed: "{count} passages could not be drafted.",
  errorCardCountZero: "Your source is too short for {count} cards. Lower the number or add more notes.",

  // Paywall (moments: wait = soft, result = strong). Prices and volumes fill
  // from the pricing contract via props — never typed here.
  offerResultTitle: "Keep this speed for every deck",
  offerResultBulletCloud: "Cloud drafting: a deck in seconds, no model download",
  offerResultBulletVolume: "{volume} cloud generations a month",
  offerResultBulletSync: "Deck sync across your devices",
  offerResultButton: "Get Pro — {price}",
  offerResultTerms: "Then {price} per month. The yearly plan is {annual} per year. Cancel anytime.",
  offerWaitTerms: "Pro, from {price}",
  offerLimitTitle: "That file needs a text layer",
  offerLimitBody: "Scanned PDFs carry no text to read. Transcribe them first, or draft from pasted notes.",

  // Contact form
  contactEmailLabel: "Your email",
  contactEmailPlaceholder: "you@example.com",
  contactMessageLabel: "How can we help?",
  contactMessagePlaceholder: "Tell us what happened — a deck that failed to build, a question about exports or plans…",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactStatusSent: "Message stored — we usually reply within two business days.",
  contactStatusError: "That didn't reach us. Please try again in a moment.",
  contactReplyNote: "We reply by email — no account needed.",
  defaultDeckName: "My deck",
  progressDetailPages: "Page {page} of {total}",
  mergeName: "Merged deck",

  // Pricing page interactions
  billingMonthly: "Monthly",
  billingAnnual: "Annual",
  billingAnnualSave: "Save {amount}/year",
  billingAnnualNote: "billed {annual}/year",
  planCtaFree: "Start free",
  planCtaPaid: "Get {tier}",
  planMostChosen: "Most chosen",
  billingUnavailable: "Checkout isn't open yet — the prices above are the published rates, and the free tool needs nothing paid.",
  faqHeading: "Frequently asked questions",
  checkedLabel: "Checked",
  makeMyFlashcards: "Make my flashcards",

  // Tool: example, privacy, cancel, reorder, badges
  headerCta: "Make flashcards",
  restoreExample: "Restore example notes",
  exampleCredit: "Example notes: short photosynthesis study notes used across this site.",
  clearNotes: "Clear notes",
  privacyLine: "Runs entirely on your device — nothing is uploaded. The first run downloads a ~0.5 GB study model from Hugging Face, cached after that.",
  cancelStopped: "Cancelled — your notes are kept.",
  undoAction: "Undo",
  undoDone: "Card restored.",
  typeQaBadge: "Q&A",
  typeTermBadge: "Term",
  typeClozeBadge: "Cloze",
  moveUp: "Move up",
  moveDown: "Move down",
  resultRegion: "Deck result",
  sourcePassages: "Source passages",
  sourcePassagesHint: "Every card's source sentence, shown with the passage it came from.",
  passagePageLabel: "PDF page {page}",
  passageLabel: "Passage {index}",
  progressEstimate: "about {seconds}s left",
  newCardPlaceholder: "New card",
  confirmedDeck: "Deck confirmed — study or export it below.",
  loadDeck: "Load",
  offerResultLine: "Want decks in seconds instead of minutes on this device? See the paid options.",
  deckLoaded: "Loaded a saved deck.",
  mergeDone: "Merged deck created.",
  undoMerge: "Undo merge",
  errorFilePages: "That PDF has {pages} pages. This version reads up to 40 — your notes are kept.",
  errorNotesTooLong: "That source is over 100,000 characters. Trim or split it — your notes are kept.",

  // Misc
  backHome: "Back to the flashcard maker",
  copyDeckJson: "Copy deck as JSON",
  copied: "Copied",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
