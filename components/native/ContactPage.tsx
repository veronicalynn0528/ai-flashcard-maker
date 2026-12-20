import { Fragment } from "react";
import { Container, Section } from "@/components/Layout";
import { ContactForm } from "@/components/site/ContactForm";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import { Rich } from "./rich";
import type { NativeRouteProps } from "./registry";

/**
 * Contact: the message form is the page's action and sits where the eye lands,
 * headed by the approved "Write a message" call; the sections then answer what
 * to include, what happens next and what support cannot cover.
 */
export default function ContactPage({ content, config }: NativeRouteProps) {
  const t = uiStringsFor(config.language);
  const writeCta = content.ctas?.[0];
  const backCta = content.ctas?.find((cta) => cta.href === "/");

  const renderSection = (s: (typeof content.sections)[number]) => {
    if (s.steps?.length) {
      return (
        <Section id={s.id} title={s.title} lead={s.body ? <Rich text={s.body} /> : undefined}>
          <ol className="doc-steps">
            {s.steps.map((step) => (
              <li key={step.title}>
                <strong>{step.title}</strong> <Rich text={step.body} />
              </li>
            ))}
          </ol>
        </Section>
      );
    }
    return (
      <Section id={s.id} title={s.title} lead={s.body ? <Rich text={s.body} /> : undefined}>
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
  };

  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <Container className="page-band ss-full">
          <div className="page-head">
            <h1>{content.h1}</h1>
            <p className="page-lede">{content.heroText ? <Rich text={content.heroText} /> : null}</p>
          </div>
        </Container>
        {/* On the page's shared left edge (120) like the band and the sections,
            not the plain container's centred 156. */}
        <Container className="ss-full">
          <section className="contact-panel" aria-labelledby="contact-panel-title">
            <h2 id="contact-panel-title">{writeCta?.label ?? t.contactSend}</h2>
            <ContactForm language={config.language} />
          </section>
        </Container>
        {content.sections.map((section) => (
          <Fragment key={section.id}>{renderSection(section)}</Fragment>
        ))}
        {backCta ? (
          <Container className="ss-full">
            <p className="page-end-links">
              <a href={backCta.href}>{backCta.label}</a>
            </p>
          </Container>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
