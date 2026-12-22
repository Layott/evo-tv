/**
 * Where a show lives on the site. One answer, because two spellings shipped:
 * the guide and the notification links built `/shows/<slug>`, which has no page
 * and answered 404, while the show page is `/show/<slug>`. `/shows/<slug>` now
 * redirects (next.config.mjs) so links already sent keep working.
 */
export function showPath(slug: string): string {
  return `/show/${slug}`;
}
