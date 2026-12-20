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
/**
 * The privacy page's one drawn anchor: which statements apply to which of the
 * two paths, so the policy's longest stretch has something to land on.
 */
function DataFlowFigure() {
  return (
    <figure className="dataflow">
      <div className="dataflow-lanes">
        <div className="dataflow-lane" data-side="device">
          <h3>Your device</h3>
          <ul>
            <li>Pasted notes and the PDF file (free path)</li>
            <li>Saved decks</li>
            <li>On-device processing — uploads nothing</li>
          </ul>
        </div>
        <div className="dataflow-lane" data-side="server">
          <h3>The site’s server</h3>
          <ul>
            <li>Cloud generation input (kept at most 7 days)</li>
            <li>Contact messages</li>
            <li>Purchase records</li>
          </ul>
        </div>
      </div>
      <figcaption>The statements below say which path each one concerns.</figcaption>
    </figure>
  );
}

/** The upload-control switch's two states, drawn: what happens to a cloud file in each. */
function RetentionStrip() {
  return (
    <figure className="switch-strip">
      <div className="switch-row">
        <span className="switch-chip" data-state="on">Switch on (default)</span>
        <span className="switch-line" aria-hidden="true"></span>
        <span className="switch-chip">Kept at most 7 days</span>
        <span className="switch-line" aria-hidden="true"></span>
        <span className="switch-chip">Deleted automatically, deletion checked</span>
      </div>
      <div className="switch-row">
        <span className="switch-chip" data-state="off">Switch off</span>
        <span className="switch-line" aria-hidden="true"></span>
        <span className="switch-chip">Deleted as soon as the job finishes</span>
      </div>
      <figcaption>The two states of the switch beside the upload control.</figcaption>
    </figure>
  );
}

export function LegalDoc({ content, config }: NativeRouteProps) {  return (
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
            {section.id === "information-handled" ? <DataFlowFigure /> : section.id === "your-files" ? <RetentionStrip /> : null}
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
              section.id === "checking-cards" || section.id === "information-use" ? (
                <div className="table-scroll">
                  <table className="compare-table" aria-labelledby={`${section.id}-title`}>
                    <thead>
                      <tr>
                        <th scope="col">{section.id === "checking-cards" ? "Review area" : "Purpose"}</th>
                        <th scope="col">{section.id === "checking-cards" ? "What to do" : "What it covers"}</th>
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
