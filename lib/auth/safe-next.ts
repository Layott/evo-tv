/**
 * The `?next=` address, only if it stays on this site (R85). Anything else,
 * including `//host` and the backslash and control character spellings browsers
 * read the same way, is dropped.
 */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !/^\/(?!\/)[^\\\u0000-\u001f]*$/.test(next)) return null;
  return next;
}
