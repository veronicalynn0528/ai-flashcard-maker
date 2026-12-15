# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
_(none yet)_

## Open issues
- 2026-12-11 · Acceptance sample flashcard-maker/text-pdf-deck plays a 9-byte stub PDF (base64 JVBERi0xLjQK = "%PDF-1.4\n", no objects/xref/text) yet expects output containing "126.00" — impossible for any correct tool; the tool's "sou — why: Verified: pdf.js extracts nothing from the stub; the same pipeline on a real text PDF (.cache/study-document.pdf, 1902 extractable chars incl. 126.00) produces the expected deck. Do not "fix" the tool for this sample and do not retry file amendments. (from run_a6880f81-331)

## Lessons
- 2026-12-13 · Reading measure: Atkinson at 1rem has ch≈11.4px but average prose chars ≈8px, so set --ss-measure in ch by measured chars/line, not by pixel width; 61ch gave ~88 chars/line and cleared the >90-char/line findings. why: pi (from run_f6e5a390-ad1)
