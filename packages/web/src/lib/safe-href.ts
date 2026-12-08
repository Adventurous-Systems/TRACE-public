/**
 * Returns a value that is safe to put in an `href`, or null.
 *
 * For text a visitor supplied, such as the page URL sent with feedback. A
 * same-site path is kept; an absolute URL is kept only for http(s). Anything
 * else (`javascript:`, `data:`, a protocol-relative `//host`) returns null, so
 * the caller shows it as plain text instead of a link. React 18 only warns on
 * a `javascript:` href; it does not block it.
 */
const BASE = 'http://trace.invalid';

export function safeHref(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;

  try {
    if (text.startsWith('/')) {
      const url = new URL(text, BASE);
      return url.origin === BASE ? `${url.pathname}${url.search}${url.hash}` : null;
    }
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}
