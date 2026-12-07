import "server-only";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isInternalHost } from "./platforms";

/**
 * A public-looking name can still point inside (`127.0.0.1.nip.io`, or a record
 * an attacker controls and changes later). The plan endpoint calls this each
 * time it hands a destination to the relay, so the check follows the DNS answer
 * of the moment and not the one the admin saw when saving.
 *
 * True when the host resolves to nothing or to any internal address. Fails
 * closed: a lookup error counts as unsafe for this poll.
 */
export async function resolvesInternal(host: string, allowInternal = false): Promise<boolean> {
  if (allowInternal) return false;
  const h = host.replace(/^\[|\]$/g, "");
  if (isIP(h)) return isInternalHost(h);
  try {
    const addrs = await lookup(h, { all: true });
    return addrs.length === 0 || addrs.some((a) => isInternalHost(a.address));
  } catch {
    return true;
  }
}
