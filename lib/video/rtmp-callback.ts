import { z } from "zod";

/**
 * The form nginx-rtmp posts to `on_publish` and `on_publish_done`, as far as this app reads it (R69).
 *
 * nginx sends a dozen fields (app, addr, tcurl, flashver...) plus the publish URL's query arguments. Only the stream
 * name and the `key` argument are read; everything else is dropped by the schema rather than carried along
 * unexamined. Lengths are bounded well above anything a real encoder sends, so a hostile caller cannot hand the
 * key hasher or the database a megabyte.
 */
export const rtmpCallbackSchema = z.object({
  name: z.string().max(200).default(""),
  key: z.string().max(256).optional(),
});

/** The callback body as the routes read it: a urlencoded form turned into the fields above. */
export function rtmpCallbackFields(body: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(body));
}
