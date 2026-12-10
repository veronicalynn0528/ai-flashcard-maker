"use client";

import { useState, type FormEvent } from "react";
import { uiStringsFor } from "@/lib/ui-strings";

type Status = { kind: "idle" | "sending" | "sent" | "error"; text: string };

/**
 * The contact form every site carries: it posts to the site's own Worker
 * (`/api/_site/contact`), which stores the message and answers with whether it
 * was kept. The status line is the form's only voice.
 */
export function ContactForm({ language }: { language: string }) {
  const t = uiStringsFor(language);
  const [status, setStatus] = useState<Status>({ kind: "idle", text: "" });

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim();
    const message = String(data.get("message") ?? "").trim();
    if (!email || message.length < 2) {
      setStatus({ kind: "error", text: t.contactStatusError });
      return;
    }
    setStatus({ kind: "sending", text: t.contactSending });
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
        }),
      });
      const body = (await response.json().catch(() => null)) as { ok?: boolean } | null;
      if (response.ok && body?.ok) {
        setStatus({ kind: "sent", text: t.contactStatusSent });
        form.reset();
      } else {
        setStatus({ kind: "error", text: t.contactStatusError });
      }
    } catch {
      setStatus({ kind: "error", text: t.contactStatusError });
    }
  }

  return (
    <form
      data-shipsite-contact
      className="contact-form"
      onSubmit={(event) => {
        void onSubmit(event);
      }}
    >
      <div className="field">
        <label htmlFor="contact-email">{t.contactEmailLabel}</label>
        <input
          className="input"
          id="contact-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder={t.contactEmailPlaceholder}
          required
        />
      </div>
      <div className="field">
        <label htmlFor="contact-message">{t.contactMessageLabel}</label>
        <textarea
          className="textarea"
          id="contact-message"
          name="message"
          rows={6}
          placeholder={t.contactMessagePlaceholder}
          required
        />
      </div>
      <button
        className="btn btn-primary"
        type="submit"
        disabled={status.kind === "sending"}
        aria-busy={status.kind === "sending" || undefined}
      >
        {status.kind === "sending" ? t.contactSending : t.contactSend}
      </button>
      <p className="contact-reply-note">{t.contactReplyNote}</p>
      <p className="contact-status" data-shipsite-status role="status" aria-live="polite">
        {status.text}
      </p>
    </form>
  );
}
