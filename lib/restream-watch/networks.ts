/**
 * Which networks are rented servers or VPNs. People watch from home and mobile networks; a restreaming machine
 * usually does not. Pure.
 */

export type NetworkKind = "hosting" | "vpn" | "residential" | "unknown";

const HOSTING_ASNS = new Set([
  14061, // DigitalOcean
  16509, // Amazon
  14618, // Amazon
  396982, // Google Cloud
  8075, // Microsoft
  16276, // OVH
  24940, // Hetzner
  63949, // Linode
  20473, // Vultr
  51167, // Contabo
  31898, // Oracle
  45102, // Alibaba
  132203, // Tencent
  60781, // Leaseweb
]);

const VPN_ASNS = new Set([
  9009, // M247, the network most consumer VPNs sit on
  212238, // Datacamp
  60068, // Datacamp
]);

const VPN_NAME = /\b(vpn|nordvpn|mullvad|protonvpn|expressvpn|surfshark|private internet access|m247|datacamp)\b/i;
const HOSTING_NAME = /\b(hosting|cloud|server|servers|datacenter|data center|colocation|vps|dedicated|digitalocean|hetzner|ovh|linode|vultr|contabo|amazon)\b/i;

export function networkKind(network: { asn: number | null; org: string | null } | null): NetworkKind {
  if (!network || network.asn === null) return "unknown";
  // Cloudflare carries both ordinary visitors and its consumer VPN, so it says nothing either way.
  if (network.asn === 13335) return "unknown";
  if (VPN_ASNS.has(network.asn) || VPN_NAME.test(network.org ?? "")) return "vpn";
  if (HOSTING_ASNS.has(network.asn) || HOSTING_NAME.test(network.org ?? "")) return "hosting";
  return "residential";
}

/** Mobile carriers, where many people share one address. */
const MOBILE_ASNS = new Set([
  29465, // MTN Nigeria
  36873, // Airtel Nigeria
  37148, // Globacom
  37076, // 9mobile
]);
const MOBILE_NAME = /\b(mtn|airtel|globacom|emts|9mobile|etisalat|safaricom|vodacom|vodafone|orange|mobile|cellular)\b/i;

export function isSharedMobileNetwork(network: { asn: number | null; org: string | null }): boolean {
  if (network.asn === null) return false;
  return MOBILE_ASNS.has(network.asn) || MOBILE_NAME.test(network.org ?? "");
}

/** Tools that fetch video to do something with it other than show it to a person. */
const NON_PLAYER = /(ffmpeg|lavf|libav|streamlink|yt-dlp|youtube-dl|\bobs\b|obs-studio|curl\/|wget\/|python-requests|python-urllib|aiohttp|go-http-client|gstreamer|\bvlc\b|libvlc)/i;

export function isNonPlayerClient(userAgent: string): boolean {
  return NON_PLAYER.test(userAgent);
}
