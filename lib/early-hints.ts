/**
 * A page's `Link` header without its image preloads.
 *
 * Cloudflare replays the header to the next visitor as Early Hints, before
 * the page itself is rendered. The font and stylesheet are the same for
 * everyone, but the opening's pictures belong to an hour in San Francisco, and
 * on a quiet site the last visit was often at another one: the browser then
 * fetched the wrong sky, some 97 KB, ahead of the right one. The framework
 * copies every preload in the page into this header, so the pictures are
 * taken out here; the page still names them (app/layout.tsx).
 */
export function hintsForAnyHour(link: string) {
  return link
    .split(/,\s*(?=<)/)
    .filter((entry) => !/;\s*as="?image"?\s*(;|$)/.test(entry))
    .join(', ');
}
