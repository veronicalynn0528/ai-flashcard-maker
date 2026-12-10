"use client";

// The site's shared chrome: one header and one footer every page renders.
// Brand mark left, nav grouped close together, the site's main action at the
// right of the same row, one menu drawer on a phone. Every word the chrome
// writes comes from lib/ui-strings.ts; every link and group comes from the
// site config the page passes in (a client component never imports
// site-config). This site launches free-first: it renders no sign-in control
// anywhere (owner-accounts.md), so the header's right end is the tool CTA.

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { uiStringsFor } from "@/lib/ui-strings";
import type { SiteConfig } from "@/lib/site-config";

export type ChromeNavLink = { label: string; href: string };
export type ChromeFooterGroup = { title: string; links: ChromeNavLink[] };

export type SiteChromeProps = {
  config: SiteConfig;
  /** Optional override for tests and static shells; the header itself reads usePathname. */
  currentPath?: string;
};

function LogoMark({ src }: { src: string }) {
  return <img src={src} width={32} height={32} alt="" aria-hidden="true" className="brand-logo" />;
}

export function SiteHeader({ config, currentPath }: SiteChromeProps) {
  const t = uiStringsFor(config.language);
  const name = config.brandName ?? "";
  const brandLogo = config.brandLogo ?? null;
  const links = config.nav ?? [];
  const pathname = usePathname();
  const path = currentPath ?? pathname ?? "";
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const isActive = (href: string) => {
    const base = href.endsWith("/") && href !== "/" ? href.slice(0, -1) : href;
    if (base === "/") return path === "/" || path === "";
    return path === base || path === `${base}/` || path.startsWith(`${base}/`);
  };

  return (
    <header className="site-header">
      <a className="skip-link" href="#main">{t.skipToContent}</a>
      <div className="site-header-inner">
        <a className="brand" href="/" aria-label={name ? `${name} — home` : undefined}>
          {brandLogo ? <LogoMark src={brandLogo} /> : null}
          <span className="brand-word">{name}</span>
        </a>
        <nav className="site-nav" aria-label={t.mainNavLabel}>
          {links.map((item) => (
            <a
              key={item.href}
              href={item.href}
              aria-current={isActive(item.href) ? "page" : undefined}
              className="site-nav-link"
            >
              {item.label}
            </a>
          ))}
        </nav>
        <div className="site-header-end">
          <a className="btn btn-primary header-cta" href="/">{t.headerCta}</a>
          <button
            type="button"
            className="menu-btn"
            aria-expanded={open}
            aria-controls="site-menu-drawer"
            aria-label={open ? t.closeMenu : t.openMenu}
            onClick={() => setOpen((value) => !value)}
          >
            <span className="menu-btn-icon" aria-hidden="true">{open ? "✕" : "☰"}</span>
          </button>
        </div>
      </div>
      {open ? (
        <div className="menu-drawer" id="site-menu-drawer">
          <nav aria-label={t.mainNavLabel} className="menu-drawer-nav">
            {links.map((item) => (
              <a
                key={item.href}
                href={item.href}
                aria-current={isActive(item.href) ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                {item.label}
              </a>
            ))}
          </nav>
          <a className="btn btn-primary menu-drawer-cta" href="/" onClick={() => setOpen(false)}>
            {t.headerCta}
          </a>
        </div>
      ) : null}
    </header>
  );
}

export function SiteFooter({ config }: SiteChromeProps) {
  const t = uiStringsFor(config.language);
  const name = config.brandName ?? "";
  const brandLogo = config.brandLogo ?? null;
  const groups = config.footerGroups ?? [];
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <a className="brand brand-invert" href="/" aria-label={name ? `${name} — home` : undefined}>
            {brandLogo ? <LogoMark src={brandLogo} /> : null}
            <span className="brand-word">{name}</span>
          </a>
          {config.footerNote ? <p className="site-footer-note">{config.footerNote}</p> : null}
        </div>
        {groups.map((group) => (
          <nav className="site-footer-group" key={group.title} aria-label={group.title}>
            <h2 className="site-footer-heading">{group.title}</h2>
            <ul className="site-footer-links">
              {group.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href}>{link.label}</a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
        <p className="site-footer-backlink">
          <a href="/">{t.backHome}</a>
        </p>
      </div>
    </footer>
  );
}
