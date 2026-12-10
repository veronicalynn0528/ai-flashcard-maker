import type { ReactNode } from "react";

/**
 * Renders one copy string that may carry `[label](href)` markdown links: the
 * text stays the approved words, the links become anchors. `mapHref` lets a
 * page point a copy link at its own anchor (the home's tool) without touching
 * the words.
 */
export function Rich({ text, mapHref }: { text: string; mapHref?: (href: string) => string }): ReactNode {
  const parts = text.split(/(\[[^\]]+\]\([^)]+\))/g);
  return (
    <>
      {parts.map((part, index) => {
        const match = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
        if (!match) return part;
        const href = mapHref ? mapHref(match[2]) : match[2];
        const external = /^https?:\/\//i.test(href);
        return (
          <a key={index} href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
            {match[1]}
          </a>
        );
      })}
    </>
  );
}
