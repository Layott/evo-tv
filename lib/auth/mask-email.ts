/** Enough of the address to recognise it, not enough to read off a shared screen. */
export function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  if (!name || !domain) return email;
  const head = name.slice(0, Math.min(3, name.length));
  return `${head}${"*".repeat(Math.max(1, name.length - head.length))}@${domain}`;
}
