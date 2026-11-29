/**
 * Non-blocking webfont loading, CSP-clean.
 *
 * A `<link rel="stylesheet">` to Google Fonts blocks first paint; on a throttled phone that measured
 * 2.9s to first contentful paint. The usual trick is `media="print"` plus an `onload` attribute that
 * flips it to `all`, but an inline event handler is exactly what `script-src 'self'` forbids, so the
 * production CSP refused it and the fonts silently never loaded.
 *
 * This module does the same job from our own bundle, where the CSP allows it. The `media="print"` link
 * is fetched without blocking rendering, and a real listener (not an attribute) flips it once loaded.
 * If anything here fails the system font stack in `tokens.css` is already applied, so text is readable
 * immediately and this is purely an upgrade.
 */
const HREF =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400..800&family=JetBrains+Mono:wght@400..700&family=Noto+Sans+Devanagari:wght@400..800&display=swap';

export function loadWebfonts(): void {
  if (typeof document === 'undefined') return;
  // The <noscript> fallback in index.html has already loaded it if scripting was off; there is nothing
  // to do and adding a second copy would just fetch the same CSS twice.
  if (document.querySelector(`link[rel="stylesheet"][href="${HREF}"]`)) return;

  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = HREF;
  link.media = 'print';
  link.addEventListener('load', () => {
    link.media = 'all';
  });
  // A failed font fetch must not break anything: the fallback stack is already in use.
  link.addEventListener('error', () => {
    link.remove();
  });
  document.head.appendChild(link);
}
