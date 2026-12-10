/**
 * The onnxruntime engine ships wasm files larger than the 25 MiB per-file deploy
 * limit (the asyncify build alone is 26.9 MB), so the page loads them at runtime
 * from jsDelivr, pinned to the exact lockfile version of onnxruntime-web.
 * checks/measure-ort-wasm.mjs compares the served files' sha256 against the
 * hashes here, so a CDN surprise fails the check instead of a visitor's deck.
 */
export const ORT_WASM_BASE =
  "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/";

export const ORT_WASM_SHA256: Record<string, string> = {
  "ort-wasm-simd-threaded.asyncify.wasm":
    "49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082",
  "ort-wasm-simd-threaded.jsep.wasm":
    "62ff86b2f2fa3a79eb87a7e4720e8ea9051942bf975f314181bf7dcef2feac06",
};
