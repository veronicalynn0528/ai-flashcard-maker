import { Fragment } from "react";

import { Container, Section } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { FaqList } from "./FaqList";
import { PlanDecision, type PlanCardData } from "./PlanDecision";
import { Rich } from "./rich";
import type { NativeRouteProps } from "./registry";

/** Which content plan item is which contract tier, and which one the contract marks most popular. */
const PLAN_IDS: Array<{ id: string; title: string; recommended?: boolean }> = [
  { id: "free", title: "Free" },
  { id: "pro", title: "Pro — monthly billing", recommended: true },
  { id: "pro-annual", title: "Pro — yearly billing" },
  { id: "pack", title: "Credit pack" },
];

/**
 * Splits one approved plan sentence into the card's scannable fields — badge,
 * saving line, big price with its unit, the price's own continuation ("for 380
 * cloud generations…"), and the rest of the body — without dropping or
 * repeating a word: the price is said once, at the top of its card.
 */
function planCardFrom(item: { title: string; body: string }): PlanCardData {
  const meta = PLAN_IDS.find((plan) => plan.title === item.title);
  const dash = item.title.indexOf(" — ");
  let body = item.body;
  let badge: string | undefined;
  let saving: string | undefined;
  let payWord: string | undefined;

  if (body.startsWith("Recommended.")) {
    badge = "Recommended.";
    body = body.slice("Recommended.".length).trim();
  }
  const saveMark = "Save 17% against monthly billing:";
  if (body.startsWith(saveMark)) {
    saving = saveMark;
    body = body.slice(saveMark.length).trim();
  }

  let lead = "";
  let figure = "";
  let unit: string | undefined;
  let priceRest = "";
  let rest = body;
  const priceMatch = /\$[\d.]+/.exec(body);
  if (priceMatch) {
    lead = body.slice(0, priceMatch.index).trim();
    if (lead.endsWith(" Pay")) {
      payWord = "Pay";
      lead = lead.slice(0, -" Pay".length).trim();
    }
    const afterPrice = body.slice(priceMatch.index + priceMatch[0].length);
    const unitMatch = /^(a month|a year|once|per month|per year)/.exec(afterPrice);
    figure = priceMatch[0];
    unit = unitMatch ? unitMatch[0] : undefined;
    let remainder = afterPrice.slice(unitMatch ? unitMatch[0].length : 0).replace(/^[,\s]+/, "");
    const firstSentence = remainder.indexOf(". ");
    if (firstSentence >= 0) {
      priceRest = remainder.slice(0, firstSentence + 1);
      rest = remainder.slice(firstSentence + 2);
    } else {
      priceRest = remainder;
      rest = "";
    }
  }

  return {
    planId: meta?.id ?? item.title,
    nameStrong: dash >= 0 ? item.title.slice(0, dash) : item.title,
    nameRest: dash >= 0 ? item.title.slice(dash + 3) : "",
    badge,
    saving,
    payWord,
    figure,
    unit,
    priceRest,
    body: [lead, rest].filter(Boolean).join(" "),
    recommended: Boolean(meta?.recommended),
  };
}

/**
 * Pricing: the four plans side by side with their exact contract numbers, the
 * commitment comparison, then billing questions. Monthly and yearly Pro are
 * both always visible; the billing toggle only marks the visitor's pick. This
 * deployment is free-first, so no checkout control is shown yet.
 */
export default function PricingPage({ content, config, route }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const plansSection = content.sections.find((s) => s.id === "plans");
  const planCards = (plansSection?.items ?? []).map(planCardFrom);
  const freeCta = content.ctas?.find((cta) => !cta.action);
  // $5 × 12 − $50: the annual saving the contract's own numbers give.
  const annualSaveAmount = "$10";

  const renderSection = (s: (typeof content.sections)[number]) => {
    if (s.id === "plans") {
      return (
        <Section id="plans" title={s.title} lead={s.body ? <Rich text={s.body} /> : undefined}>
          <PlanDecision
            cards={planCards}
            freeCta={freeCta ? { label: freeCta.label, href: freeCta.href } : undefined}
            language={config.language}
            saveAmount={annualSaveAmount}
          />
          <p className="plans-note">{t.billingUnavailable}</p>
        </Section>
      );
    }
    if (s.id === "comparison" && s.table) {
      return (
        <Section id="comparison" title={s.title} lead={s.body ? <Rich text={s.body} /> : undefined}>
          <div className="table-scroll">
            <table className="compare-table">
              <caption>{s.table.caption}</caption>
              <thead>
                <tr>
                  {s.table.columns.map((column) => (
                    <th key={column} scope="col">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.table.rows.map((row, index) => (
                  <tr key={row.recordKey ?? index} data-record-key={row.recordKey}>
                    {row.cells.map((cell, cellIndex) =>
                      cellIndex === 0 ? (
                        <th key={cellIndex} scope="row">
                          {cell}
                        </th>
                      ) : (
                        <td key={cellIndex}>{cell}</td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {s.table.lastCheckedAt ? (
            <p className="table-note">
              {t.checkedLabel} <time dateTime={s.table.lastCheckedAt}>{s.table.lastCheckedAt}</time>
            </p>
          ) : null}
        </Section>
      );
    }
    if (s.id === "free-vs-paid") {
      // The approved answer keeps every word but scans: its first sentence is
      // the lead, the rest breaks into short paragraphs, then the when-to list.
      const sentences = (s.body ?? "").split(/(?<=[.!?])\s+/);
      const followParas: string[] = [];
      let buffer: string[] = [];
      for (const sentence of sentences.slice(1)) {
        buffer.push(sentence);
        if (buffer.length === 2) {
          followParas.push(buffer.join(" "));
          buffer = [];
        }
      }
      if (buffer.length) followParas.push(buffer.join(" "));
      return (
        <Section id="free-vs-paid" title={s.title} lead={sentences[0]}>
          {followParas.map((para) => (
            <p key={para.slice(0, 32)} className="prose-follow"><Rich text={para} /></p>
          ))}
          {s.items?.length ? (
            <dl className="doc-dl">
              {s.items.map((item) => (
                <Fragment key={item.title}>
                  <dt>{item.title}</dt>
                  <dd>
                    <Rich text={item.body} />
                  </dd>
                </Fragment>
              ))}
            </dl>
          ) : null}
        </Section>
      );
    }
    if (s.id === "faq") {
      return (
        <Section id="faq" title={s.title} lead={s.body ? <Rich text={s.body} /> : undefined}>
          <FaqList items={content.faq ?? []} />
        </Section>
      );
    }
    return null;
  };

  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <Container className="ss-full page-band">
          <div className="page-head">
            <h1>{content.h1}</h1>
            <p className="page-lede">{content.heroText ? <Rich text={content.heroText} /> : null}</p>
          </div>
        </Container>
        {content.sections.map((section) => renderSection(section))}
        {route.lastModified ? (
          <Container className="ss-full">
            <p className="table-note page-updated">
              Last updated: <time dateTime={route.lastModified}>{route.lastModified}</time>
            </p>
          </Container>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
