/**
 * The RTMP server an encoder (OBS) is pointed at. The one place this address is
 * read: the admin stream dialog, the partner stream-key screen and the ingest
 * details all ask here, so a new droplet IP is one `.env` edit.
 *
 * The localhost fallback is local development only. Screens that show the
 * address to a person check `isRtmpIngestConfigured()` first, so production
 * never advertises an address nobody can reach.
 */
export function rtmpIngestServer(): string {
  return process.env.RTMP_INGEST_URL?.trim() || "rtmp://localhost:1935/live";
}

/** True when `RTMP_INGEST_URL` is set. */
export function isRtmpIngestConfigured(): boolean {
  return Boolean(process.env.RTMP_INGEST_URL?.trim());
}
