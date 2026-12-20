import { Fragment } from "react";
import { Cards, Closing, Container, Points, Section } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { FaqList } from "./FaqList";
import FlashcardMaker from "./FlashcardMaker";
import { Rich } from "./rich";
import type { NativeRouteProps } from "./registry";

// Long-form file guidance belongs with the page's questions, not in a run of
// separate sections between the example and the visitor's next action. The
// copy stays intact inside one labelled disclosure in the FAQ.
const FILE_GUIDE_IDS = new Set([
  "pdf-excerpt",
  "pdf-checked-cards",
  "pdf-excerpt-cta",
  "pdf-requirements",
  "notes-powerpoint",
  "long-pdfs",
  "pdf-faq",
]);

/**
 * The home, from its drawing: the first screen is the compact hero beside the
 * source-to-deck workbench (nothing between headline and tool); below it the
 * page answers how it works, what the cards look like, where the limits are
 * and the ways to use a deck, then hands the visitor back to the tool.
 */
export default function HomePage({ route, content, config }: NativeRouteProps) {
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

  const fileGuideSections = content.sections.filter((section) => FILE_GUIDE_IDS.has(section.id) && section.id !== "pdf-faq");
  const fileQuestions = content.sections.find((section) => section.id === "pdf-faq");

  const faqBlock = (
    <Section id="faq" title={t.faqHeading}>
      <FaqList items={content.faq ?? []}>
        {fileQuestions ? (
          <details id={fileQuestions.id} className="faq-item">
            <summary>{fileQuestions.title}</summary>
            <dl className="doc-dl file-guide">
              {fileGuideSections.map((section) => (
                <Fragment key={section.id}>
                  <dt id={section.id}>{section.title}</dt>
                  <dd><Rich text={section.body} /></dd>
                </Fragment>
              ))}
              {fileQuestions.items?.map((item) => (
                <Fragment key={item.title}>
                  <dt>{item.title}</dt>
                  <dd><Rich text={item.body} /></dd>
                </Fragment>
              ))}
            </dl>
          </details>
        ) : null}
      </FaqList>
    </Section>
  );

  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <Container className="hero ss-full">
          <div className="hero-grid">
            <div className="hero-copy">
              <h1>{content.h1}</h1>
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
          <p className="hero-lede hero-intro"><Rich text={content.heroText} /></p>
        </Container>
        {content.sections.map((section, index) => (
          <Fragment key={section.id}>
            {index === closingIndex ? faqBlock : null}
            {FILE_GUIDE_IDS.has(section.id) ? null : renderSection(section)}
          </Fragment>
        ))}
        {closingIndex < 0 ? faqBlock : null}
        {route.lastModified ? (
          <Container>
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
