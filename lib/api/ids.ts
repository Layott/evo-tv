/**
 * Generate a prefixed random id using crypto.getRandomValues (16 hex chars = 8 bytes).
 */
export function generateId(prefix: string): string {
  return (
    prefix +
    "_" +
    Array.from(crypto.getRandomValues(new Uint8Array(8)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}
