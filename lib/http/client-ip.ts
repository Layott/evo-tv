import { BlockList, isIP } from "node:net";

/**
 * The visitor's address. The website is served through Cloudflare, and Caddy
 * replaces `x-forwarded-for` with whoever connected to it, so there the first
 * hop is a Cloudflare server shared by many visitors. `cf-connecting-ip` names
 * the visitor, and is believed only when a Cloudflare address did connect:
 * anyone can send that header straight to the origin.
 *
 * Ranges from https://www.cloudflare.com/ips (checked 22 December 2026).
 */
const RANGES = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];

const cloudflare = new BlockList();
for (const range of RANGES) {
  const [net, bits] = range.split("/") as [string, string];
  cloudflare.addSubnet(net, Number(bits), net.includes(":") ? "ipv6" : "ipv4");
}

function isCloudflare(ip: string): boolean {
  const family = isIP(ip);
  return family !== 0 && cloudflare.check(ip, family === 6 ? "ipv6" : "ipv4");
}

export function clientIp(h: { get(name: string): string | null }): string | null {
  const peer = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
  if (!peer || !isCloudflare(peer)) return peer;
  return h.get("cf-connecting-ip")?.trim() || peer;
}
