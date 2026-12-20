"use client";

import { useState } from "react";
import { uiStringsFor } from "@/lib/ui-strings";

export type PlanCardData = {
  planId: string;
  nameStrong: string;
  nameRest: string;
  badge?: string;
  saving?: string;
  payWord?: string;
  figure: string;
  unit?: string;
  priceRest: string;
  body: string;
  recommended: boolean;
};

/**
 * The pricing page's plan decision: the billing toggle (monthly first, the
 * annual saving beside it) above the four scannable plan cards. Both billing
 * options always stay in the page with their full prices; the toggle only
 * marks which commitment is the visitor's pick.
 */
export function PlanDecision({
  cards,
  freeCta,
  language,
  saveAmount,
}: {
  cards: PlanCardData[];
  freeCta?: { label: string; href: string };
  language: string;
  saveAmount: string;
}) {
  const t = uiStringsFor(language);
  const [billing, setBilling] = useState<"month" | "year">("month");

  return (
    <div className="plan-decision">
      <div className="plan-toolbar">
        <div className="plan-toggle">
          <button type="button" aria-pressed={billing === "month"} onClick={() => setBilling("month")}>
            {t.billingMonthly}
          </button>
          <button type="button" aria-pressed={billing === "year"} onClick={() => setBilling("year")}>
            {t.billingAnnual}
            <span className="plan-toggle-save">{t.billingAnnualSave.replace("{amount}", saveAmount)}</span>
          </button>
        </div>
      </div>
      <div className="plans-grid" data-billing={billing}>
        {cards.map((card) => (
          <article
            key={card.planId}
            className={[
              "plan-card",
              card.recommended ? "recommended" : "",
              billing === "year" && card.planId === "pro-annual" ? "chosen" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {card.badge ? <span className="plan-badge">{card.badge}</span> : null}
            <h3 className="plan-name">
              {card.nameStrong}
              {card.nameRest ? <span className="plan-name-rest"> — {card.nameRest}</span> : null}
            </h3>
            {card.saving ? <p className="plan-saving">{card.saving}</p> : null}
            <p className="plan-price">
              {card.payWord ? <small>{card.payWord} </small> : null}
              {card.figure}
              {card.unit ? <small> {card.unit}</small> : null}
            </p>
            {card.priceRest ? <p className="plan-price-rest">{card.priceRest}</p> : null}
            {card.body ? <p className="plan-body">{card.body}</p> : null}
            {card.planId === "free" && freeCta ? (
              <a className="btn" href={freeCta.href}>
                {freeCta.label}
              </a>
            ) : null}
          </article>
        ))}
      </div>
      <figure className="allowance-chart">
        <figcaption>Cloud generations each option includes</figcaption>
        <dl className="allowance-bars">
          <div>
            <dt>Free</dt>
            <dd>
              <span className="allowance-bar allowance-bar-free" style={{ inlineSize: "4%" }} aria-hidden="true"></span>
              <span className="allowance-val">0 — generation runs on your device</span>
            </dd>
          </div>
          <div>
            <dt>Pro monthly</dt>
            <dd>
              <span className="allowance-bar" style={{ inlineSize: "100%" }} aria-hidden="true"></span>
              <span className="allowance-val">380 a month · $5</span>
            </dd>
          </div>
          <div>
            <dt>Pro yearly</dt>
            <dd>
              <span className="allowance-bar" style={{ inlineSize: "100%" }} aria-hidden="true"></span>
              <span className="allowance-val">380 a month · $50 a year</span>
            </dd>
          </div>
          <div>
            <dt>Credit pack</dt>
            <dd>
              <span className="allowance-bar allowance-bar-pack" style={{ inlineSize: "25%" }} aria-hidden="true"></span>
              <span className="allowance-val">95 once, never expire</span>
            </dd>
          </div>
        </dl>
      </figure>
    </div>
  );
}
