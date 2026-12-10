// postbuild: the onnxruntime engine ships wasm files larger than the 25 MiB
// per-file deploy limit (ort-wasm-simd-threaded.asyncify.wasm alone is 26.9 MB).
// The page loads the engine at runtime from jsDelivr, pinned to the exact
// lockfile version (lib/ort-pin.ts), so the copies the bundler emits into
// dist/_next/static/media must not reach the deploy: this deletes them and
// then walks all of dist to fail the build if any over-limit file survives.
import { readdirSync, statSync, rmSync } from "node:fs";
import { join } from "node:path";

const LIMIT = 25 * 1024 * 1024;
const mediaDir = join("dist", "_next", "static", "media");

let removed = 0;
try {
  for (const name of readdirSync(mediaDir)) {
    if (!/^ort-wasm-.*\.wasm$/i.test(name)) continue;
    rmSync(join(mediaDir, name));
    removed += 1;
  }
} catch {
  // No media directory: nothing emitted, nothing to prune.
}

const oversize = [];
const walk = (dir) => {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (statSync(path).size > LIMIT) oversize.push(path);
  }
};
walk("dist");

if (oversize.length) {
  console.error(`prune-ort-wasm: files over the ${LIMIT}-byte deploy limit remain in dist: ${oversize.join(", ")}`);
  process.exit(1);
}
console.log(`prune-ort-wasm: removed ${removed} bundler-emitted engine wasm file(s); dist is within the per-file deploy limit`);
