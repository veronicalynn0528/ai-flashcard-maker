// Copies the pdf.js worker into public/vendor so the tool's PDF reader gets a
// same-origin worker script (a CDN worker URL would be a cross-origin script
// the page cannot start). Runs from the prebuild step; the copied file is
// build output, regenerated on every build.
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const target = join(root, "public", "vendor");
mkdirSync(target, { recursive: true });
const worker = join(root, "node_modules", "pdfjs-dist", "build", "pdf.worker.min.mjs");
copyFileSync(worker, join(target, "pdf.worker.min.mjs"));
console.log("copied pdf.worker.min.mjs -> public/vendor/");
