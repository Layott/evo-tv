import { describe, expect, it } from "vitest";
import { rtmpCallbackFields, rtmpCallbackSchema } from "@/lib/video/rtmp-callback";

const parse = (body: string) => rtmpCallbackSchema.safeParse(rtmpCallbackFields(body));

describe("nginx-rtmp callback body (R69)", () => {
  it("reads the stream name and the key argument nginx forwards", () => {
    const r = parse("app=live&flashver=FMLE&name=stream_a_low&key=sk_live_abc&addr=10.0.0.5&call=publish");
    expect(r.success && r.data).toEqual({ name: "stream_a_low", key: "sk_live_abc" });
  });

  it("drops every field it does not read", () => {
    const r = parse("name=x&tcurl=rtmp://h/live&swfurl=&pageurl=");
    expect(r.success && Object.keys(r.data)).toEqual(["name"]);
  });

  it("treats a missing name as empty, so the route answers its own 'missing key' refusal", () => {
    const r = parse("app=live");
    expect(r.success && r.data.name).toBe("");
  });

  it("refuses a name or key far longer than any encoder sends", () => {
    expect(parse(`name=${"a".repeat(201)}`).success).toBe(false);
    expect(parse(`name=s&key=${"k".repeat(257)}`).success).toBe(false);
  });
});
