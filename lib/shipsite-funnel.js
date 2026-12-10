// TEMPORARY LOCAL STAND-IN for the platform-owned selling funnel delegate.
// The platform's build writes lib/shipsite-funnel.js fresh every time
// (lib/shipsite-funnel.d.ts); this copy exists only so the local build and
// visual pass can run before the platform's fix lands. DELETE BEFORE COMMIT.
// Reports paywall_shown and cta_click from the data-shipsite-paywall /
// data-shipsite-cta marks; the first install on a page wins.
export function installShipsiteFunnel(emit) {
  if (typeof window === "undefined") return;
  const w = window;
  if (w.__shipsiteFunnelInstalled) return;
  w.__shipsiteFunnelInstalled = true;
  const seen = new WeakSet();
  const report = (el, name) => {
    if (!el || seen.has(el)) return;
    seen.add(el);
    const props = {};
    for (const attr of ["moment", "offer", "tier", "variant", "where", "reason"]) {
      const v = el.getAttribute(`data-shipsite-${attr}`);
      if (v) props[attr] = v;
    }
    try {
      emit(name, props);
    } catch {}
  };
  const watch = () =>
    document.querySelectorAll("[data-shipsite-paywall]").forEach((el) => {
      if (!seen.has(el) && typeof IntersectionObserver === "function") io.observe(el);
      else report(el, "paywall_shown");
    });
  const io = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            report(entry.target, "paywall_shown");
            io.unobserve(entry.target);
          }
        }
      }, { threshold: 0.4 })
    : null;
  watch();
  if (typeof MutationObserver === "function") {
    new MutationObserver(watch).observe(document.body, { childList: true, subtree: true });
  }
  document.addEventListener(
    "click",
    (event) => {
      const el = event.target instanceof Element ? event.target.closest("[data-shipsite-cta]") : null;
      if (el) report(el, "cta_click");
    },
    true,
  );
}
