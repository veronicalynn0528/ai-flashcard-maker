import type { ReactNode } from "react";
import { Rich } from "./rich";

/** The page's question and answer pairs, one collapsible item per question. */
export function FaqList({ items, children }: { items: ReadonlyArray<{ question: string; answer: string }>; children?: ReactNode }) {
  return (
    <div className="faq-list">
      {items.map((entry) => (
        <details key={entry.question} className="faq-item">
          <summary>{entry.question}</summary>
          <p>
            <Rich text={entry.answer} />
          </p>
        </details>
      ))}
      {children}
    </div>
  );
}
