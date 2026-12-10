import { Fragment } from "react";
import { Cards, Closing, Container, Points, Section } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { FaqList } from "./FaqList";
import FlashcardMaker from "./FlashcardMaker";
import { Rich } from "./rich";
import type { NativeRouteProps } from "./registry";

/**
 * The home, from its drawing: the first screen is the compact hero beside the
 * source-to-deck workbench (nothing between headline and tool); below it the
 * page answers how it works, what the cards look like, where the limits are
 * and the ways to use a deck, then hands the visitor back to the tool.
 */
export default function HomePage({ content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const inTool = (href: string) => (href === "/" ? "#tool" : href);
  const closingIndex = content.sections.findIndex((s) => s.id === "make-cards");
  const primaryCta = content.ctas?.find((c) => c.primary);

  const renderSection = (s: (typeof content.sections)[number]) => {
    if (s.id === "tool") {
      return (
        <Section id="how-it-works" title={s.title}>
          {s.body ? <p><Rich text={s.body} /></p> : null}
          {s.steps?.length ? (
            <Points
              ordered
              items={s.steps.map((step) => ({ key: step.title, title: step.title, text: <Rich text={step.body} /> }))}
            />
          ) : null}
        </Section>
      );
    }
    if (s.id === "make-cards") {
      return (
        <Closing
          id="make-cards"
          className="closing-band"
          title={s.title}
          line={s.body ? <Rich text={s.body} mapHref={inTool} /> : undefined}
          action={
            primaryCta ? (
              <a className="btn btn-primary btn-lg" href="#tool">
                {primaryCta.label}
              </a>
            ) : (
              <a className="btn btn-primary btn-lg" href="#tool">
                {t.makeMyFlashcards}
              </a>
            )
          }
        />
      );
    }
    return (
      <Section id={s.id} title={s.title} lead={s.body ? <Rich text={s.body} /> : undefined}>
        {s.items?.length ? (
          <Cards>
            {s.items.map((item) => (
              <article key={item.title} className="doc-card">
                <h3>{item.title}</h3>
                <p>
                  <Rich text={item.body} />
                </p>
              </article>
            ))}
          </Cards>
        ) : null}
      </Section>
    );
  };

  const faqBlock = (
    <Section id="faq" title={t.faqHeading}>
      <FaqList items={content.faq ?? []} />
    </Section>
  );

  return (
    <>
      <SiteHeader
        brandName={config.brandName}
        brandLogo={config.brandLogo}
        nav={config.nav}
        language={config.language}
      />
      <main id="main">
        <Container className="hero">
          <div className="hero-grid">
            <div className="hero-copy">
              <h1>{content.h1}</h1>
              <p className="hero-lede"><Rich text={content.heroText} /></p>
              <div className="hero-ctas">
                {content.ctas?.map((cta) => (
                  <a key={cta.label} href={inTool(cta.href)}>
                    {cta.label}
                  </a>
                ))}
              </div>
            </div>
            <FlashcardMaker language={config.language} />
          </div>
        </Container>
        {content.sections.map((section, index) => (
          <Fragment key={section.id}>
            {index === closingIndex ? faqBlock : null}
            {renderSection(section)}
          </Fragment>
        ))}
        {closingIndex < 0 ? faqBlock : null}
      </main>
      <SiteFooter
        brandName={config.brandName}
        brandLogo={config.brandLogo}
        footerGroups={config.footerGroups}
        footerNote={config.footerNote}
        language={config.language}
      />
    </>
  );
}
