"use client";

// Reports price_view once, when the pricing page's plans area first enters the
// viewport (owner-accounts.md "Events": at the moment it happens, never on page
// load). Renders nothing.

import { useEffect, useRef } from "react";
import { track } from "@/lib/shipsite-events";

export default function PriceViewProbe() {
  const seenRef = useRef(false);
  useEffect(() => {
    const area = document.getElementById("plans");
    if (!area || seenRef.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting || seenRef.current) continue;
          seenRef.current = true;
          track("price_view", { where: "pricing_page", default_billing: "annual" });
          observer.disconnect();
        }
      },
      { threshold: 0.3 },
    );
    observer.observe(area);
    return () => observer.disconnect();
  }, []);
  return null;
}
