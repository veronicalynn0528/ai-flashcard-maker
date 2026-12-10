"use client";

// The site's analytics tags (owner-accounts.md "Analytics"). lib/site-config.json
// carries the key analyticsTags ({ga4, clarity, cloudflare, gtm, plausible}), kept
// current by Shipsite from the owner's settings — never a hard-coded id here. One
// component in the site's layout reads it and loads, on the production site only
// and never on a preview, each platform the owner has:
//   GA4 (gtag), Plausible (its script + its data-domain attribute), Clarity,
//   Google Tag Manager (dataLayer + gtm.start, then gtm.js?id=…) and Cloudflare
//   Web Analytics (beacon.min.js + data-cf-beacon). A platform without its key is
// not loaded. Site code never holds a <script> element or dangerouslySetInnerHTML
// (the code check refuses both): the component renders nothing and, in a
// useEffect, appends each tag with document.createElement("script") to
// document.head, each vendor's bootstrap (window.dataLayer and gtag, the
// window.clarity queue) written as ordinary code in the effect, never as script
// text. gtag pushes its arguments object itself (window.gtag = function () {
// window.dataLayer.push(arguments); }): a rest-parameter arrow pushes an array,
// which gtag.js ignores (BPM Finder, 2026-12-07).

import { useEffect } from "react";
import { isPreviewDeployment } from "@/lib/site-config";
import rawSiteConfig from "@/lib/site-config.json";

type AnalyticsTagSet = {
  ga4?: string;
  clarity?: string;
  cloudflare?: string;
  gtm?: string;
  plausible?: { src: string; domain: string };
};

const siteConfigJson = rawSiteConfig as { analyticsTags?: AnalyticsTagSet };

let installed = false;

function appendScript(src: string, attributes: Record<string, string> = {}): void {
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    if (installed || typeof window === "undefined" || isPreviewDeployment()) return;
    installed = true;
    const tags = siteConfigJson.analyticsTags ?? {};
    const w = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      clarity?: ((...args: unknown[]) => void) & { q?: unknown[]; l?: number };
    };
    if (tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      // The arguments object itself, never a rest-parameter array (see above).
      w.gtag = function () {
        (w.dataLayer as unknown[]).push(arguments);
      };
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4, {});
    }
    if (tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      (w.dataLayer as unknown[]).push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }
    if (tags.clarity) {
      w.clarity =
        w.clarity ||
        function (...argumentsList: unknown[]) {
          (w.clarity!.q = w.clarity!.q || []).push(argumentsList);
        };
      w.clarity.l = Date.now();
      appendScript(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }
    if (tags.plausible?.src && tags.plausible?.domain) {
      appendScript(tags.plausible.src, { "data-domain": tags.plausible.domain });
    }
    if (tags.cloudflare) {
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }
  }, []);
  return null;
}
