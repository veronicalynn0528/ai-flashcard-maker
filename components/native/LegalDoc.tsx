import { Fragment } from "react";
import { Container, Section } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { Rich } from "./rich";
import type { NativeRouteProps } from "./registry";

/**
 * The policy pages' shared document layout: the page's head, then its sections
 * in the approved order as a long read (the kit's page index rides beside it).
 * Contact and the home carry their own compositions; these four pages share
 * one honest document shape.
 */
export function LegalDoc({ content, config }: NativeRouteProps) {
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <Container className="ss-full page-band">
          <div className="page-head">
            <h1>{content.h1}</h1>
            <p className="page-lede"><Rich text={content.heroText} /></p>
          </div>
        </Container>
        {content.sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}>
            {section.body ? <p><Rich text={section.body} /></p> : null}
            {section.steps?.length ? (
              <ol className="doc-steps">
                {section.steps.map((step) => (
                  <li key={step.title}>
                    <strong>{step.title}</strong> <Rich text={step.body} />
                  </li>
                ))}
              </ol>
            ) : null}
            {section.items?.length ? (
              section.id === "checking-cards" ? (
                <div className="table-scroll">
                  <table className="compare-table" aria-labelledby={`${section.id}-title`}>
                    <thead>
                      <tr>
                        <th scope="col">Review area</th>
                        <th scope="col">What to do</th>
                      </tr>
                    </thead>
                    <tbody>
                      {section.items.map((item) => (
                        <tr key={item.title}>
                          <th scope="row">{item.title}</th>
                          <td><Rich text={item.body} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <dl className="doc-dl">
                  {section.items.map((item) => (
                    <Fragment key={item.title}>
                      <dt>{item.title}</dt>
                      <dd>
                        <Rich text={item.body} />
                      </dd>
                    </Fragment>
                  ))}
                </dl>
              )
            ) : null}
          </Section>
        ))}
        {content.ctas?.length ? (
          <Container className="ss-full">
            <p className="page-end-links">
              {content.ctas.map((cta) => (
                <a key={cta.label} href={cta.href}>
                  {cta.label}
                </a>
              ))}
            </p>
          </Container>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
