"use client";
// The owner's analytics tags (owner-accounts.md "Analytics"): read from
// lib/site-config.json, key analyticsTags, each key only when the owner has
// that platform. Production site only — a preview (the NEXT_PUBLIC_BUILD_ENV
// the deploy agent sets, "preview" vs "production") never loads them, and with
// no ids connected the component renders nothing. Ids are never written here
// and never read from the environment: Shipsite keeps analyticsTags current in
// lib/site-config.json, so the owner changing an id changes that one key and
// the page picks it up. The kit's track() reports the plan's events to each
// loaded platform (lib/shipsite-events.ts); the hosts are allowed by the
// production CSP (worker.mjs, scripts/csp-script-hosts.mjs).
import { useEffect } from "react";
import siteConfig from "@/lib/site-config.json";

type OwnerAnalyticsTags = {
  ga4?: string;
  clarity?: string;
  cloudflare?: string;
  gtm?: string;
  plausible?: { src?: string; domain?: string } | null;
};

const tags = (siteConfig as { analyticsTags?: OwnerAnalyticsTags | null }).analyticsTags ?? null;

function script(src: string, attrs: Record<string, string> = {}): HTMLScriptElement {
  const el = document.createElement("script");
  el.src = src;
  el.async = true;
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

export function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production" || !tags) return;
    const head = document.head;
    if (tags.ga4) {
      head.appendChild(script(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`));
      // GA4's own loader: the dataLayer queue, then the config for the id.
      const gtag = document.createElement("script");
      gtag.text =
        "window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)};gtag('js',new Date());" +
        `gtag('config','${tags.ga4}');`;
      head.appendChild(gtag);
    }
    if (tags.gtm) {
      const gtm = document.createElement("script");
      gtm.text =
        "(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});" +
        "var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;" +
        `j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})` +
        `(window,document,'script','dataLayer','${tags.gtm}');`;
      head.appendChild(gtm);
    }
    if (tags.clarity) {
      const clarity = document.createElement("script");
      clarity.text =
        "(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};" +
        "t=l.createElement(r);t.async=1;t.src='https://www.clarity.ms/tag/'+i;" +
        `y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})` +
        `(window,document,'clarity','script','${tags.clarity}');`;
      head.appendChild(clarity);
    }
    if (tags.cloudflare) {
      head.appendChild(script("https://static.cloudflareinsights.com/beacon.min.js", { "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }) }));
    }
    if (tags.plausible?.src) {
      const attrs: Record<string, string> = {};
      if (tags.plausible.domain) attrs["data-domain"] = tags.plausible.domain;
      head.appendChild(script(tags.plausible.src, attrs));
    }
  }, []);
  return null;
}
