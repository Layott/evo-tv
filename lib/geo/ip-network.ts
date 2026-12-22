import "server-only";

/**
 * Whose network an address is on, from a local ASN database file (deploy/geoip-refresh.sh). No file, no answer:
 * callers treat the network as unknown.
 */

export interface IpNetwork {
  asn: number;
  org: string;
}

const DB_PATH = process.env.GEOIP_ASN_DB_PATH ?? "/srv/evotv/geoip/asn.mmdb";

type AsnReader = {
  asn: (ip: string) => { autonomousSystemNumber?: number; autonomousSystemOrganization?: string };
};

let readerPromise: Promise<AsnReader | null> | null = null;

function openReader(): Promise<AsnReader | null> {
  readerPromise ??= (async () => {
    try {
      const fs = await import("node:fs/promises");
      const buffer = await fs.readFile(DB_PATH);
      const { Reader } = await import("@maxmind/geoip2-node");
      return Reader.openBuffer(buffer) as unknown as AsnReader;
    } catch {
      console.warn(`[geo] no network database at ${DB_PATH}. Run deploy/geoip-refresh.sh to add one.`);
      return null;
    }
  })();
  return readerPromise;
}

export async function networkOf(ip: string | null | undefined): Promise<IpNetwork | null> {
  if (!ip) return null;
  const reader = await openReader();
  if (!reader) return null;
  try {
    const found = reader.asn(ip);
    if (!found.autonomousSystemNumber) return null;
    return { asn: found.autonomousSystemNumber, org: found.autonomousSystemOrganization ?? "" };
  } catch {
    return null;
  }
}
