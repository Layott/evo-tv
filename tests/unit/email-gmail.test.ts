import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildMimeMessage,
  encodeAddress,
  encodeHeaderValue,
  GmailError,
  type GmailEnv,
  isGmailConfigured,
  resetGmailTokenCache,
  sendViaGmail,
} from "@/lib/email/gmail";

const ENV = {
  GMAIL_CLIENT_ID: "client-id",
  GMAIL_CLIENT_SECRET: "client-secret",
  GMAIL_REFRESH_TOKEN: "refresh-token",
  GMAIL_FROM: "EVO TV <evotv.sender@gmail.com>",
} satisfies GmailEnv;

function decodeRaw(body: string): string {
  const { raw } = JSON.parse(body) as { raw: string };
  return Buffer.from(raw, "base64url").toString("utf8");
}

function bodyPart(mime: string, contentType: string): string {
  const at = mime.indexOf(`Content-Type: ${contentType}`);
  const start = mime.indexOf("\r\n\r\n", at) + 4;
  const end = mime.indexOf("\r\n--", start);
  return Buffer.from(mime.slice(start, end === -1 ? undefined : end).replace(/\r\n/g, ""), "base64").toString("utf8");
}

describe("isGmailConfigured", () => {
  it("needs all three of client id, secret and refresh token", () => {
    expect(isGmailConfigured(ENV)).toBe(true);
    expect(isGmailConfigured({ ...ENV, GMAIL_REFRESH_TOKEN: "" })).toBe(false);
    expect(isGmailConfigured({ ...ENV, GMAIL_CLIENT_SECRET: "  " })).toBe(false);
    expect(isGmailConfigured({})).toBe(false);
  });
});

describe("header encoding", () => {
  it("leaves plain ASCII alone", () => {
    expect(encodeHeaderValue("Confirm your EVO TV username")).toBe("Confirm your EVO TV username");
  });

  it("encodes non-ASCII as RFC 2047 words that never split a character", () => {
    const subject = "Bienvenue sur EVO TV, à bientôt ✨ ".repeat(4).trim();
    const encoded = encodeHeaderValue(subject);
    const words = encoded.split("\r\n ");
    expect(words.length).toBeGreaterThan(1);
    for (const w of words) {
      expect(w).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
      expect(w.length).toBeLessThanOrEqual(75);
    }
    const decoded = words
      .map((w) => Buffer.from(w.slice(10, -2), "base64").toString("utf8"))
      .join("");
    expect(decoded).toBe(subject);
  });

  it("quotes an ASCII display name and encodes a non-ASCII one", () => {
    expect(encodeAddress("EVO TV <a@b.co>")).toBe('"EVO TV" <a@b.co>');
    expect(encodeAddress("a@b.co")).toBe("a@b.co");
    expect(encodeAddress("Ọlá <a@b.co>")).toMatch(/^=\?UTF-8\?B\?.+\?= <a@b\.co>$/);
  });
});

describe("buildMimeMessage", () => {
  const date = new Date("2026-11-30T15:00:00Z");

  it("sends text and html as multipart/alternative, both readable back", () => {
    const mime = buildMimeMessage(
      {
        from: "EVO TV <evotv.sender@gmail.com>",
        to: "viewer@example.com",
        subject: "Your code",
        text: "Your code is 123456",
        html: "<p>Your code is <b>123456</b></p>",
      },
      { boundary: "b1", date },
    );
    expect(mime).toContain('From: "EVO TV" <evotv.sender@gmail.com>\r\n');
    expect(mime).toContain("To: viewer@example.com\r\n");
    expect(mime).toContain("Subject: Your code\r\n");
    expect(mime).toContain("Date: Mon, 30 Nov 2026 15:00:00 GMT\r\n");
    expect(mime).toContain('Content-Type: multipart/alternative; boundary="b1"');
    expect(mime.trimEnd().endsWith("--b1--")).toBe(true);
    expect(bodyPart(mime, "text/plain")).toBe("Your code is 123456");
    expect(bodyPart(mime, "text/html")).toBe("<p>Your code is <b>123456</b></p>");
  });

  it("sends html alone when there is no text", () => {
    const mime = buildMimeMessage({ to: "v@example.com", subject: "Receipt", html: "<p>Paid</p>" }, { date });
    expect(mime).not.toContain("multipart");
    expect(mime).not.toContain("From:");
    expect(bodyPart(mime, "text/html")).toBe("<p>Paid</p>");
  });

  it("wraps base64 bodies at 76 characters", () => {
    const mime = buildMimeMessage({ to: "v@example.com", subject: "Long", html: "x".repeat(500) }, { date });
    const body = mime.slice(mime.indexOf("\r\n\r\n") + 4);
    for (const line of body.split("\r\n")) expect(line.length).toBeLessThanOrEqual(76);
  });

  it("refuses a line break in any header (header injection)", () => {
    const base = { to: "v@example.com", subject: "Hi", html: "<p>x</p>" };
    expect(() => buildMimeMessage({ ...base, replyTo: "a@b.co\r\nBcc: everyone@x.co" })).toThrow(GmailError);
    expect(() => buildMimeMessage({ ...base, subject: "Hi\nBcc: x@y.co" })).toThrow(/line break/);
    expect(() => buildMimeMessage({ ...base, to: "v@example.com\r\nBcc: x@y.co" })).toThrow(/line break/);
  });

  it("refuses an empty recipient", () => {
    expect(() => buildMimeMessage({ to: "  ", subject: "Hi", html: "<p>x</p>" })).toThrow(/no recipient/);
  });
});

describe("sendViaGmail", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    resetGmailTokenCache();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("refreshes a token, sends the message, and returns Gmail's id", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { access_token: "at-1", expires_in: 3600 }))
      .mockResolvedValueOnce(json(200, { id: "msg-1" }));

    const result = await sendViaGmail({ to: "v@example.com", subject: "Hi", text: "t", html: "<p>h</p>" }, ENV);
    expect(result).toEqual({ id: "msg-1" });

    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0];
    expect(tokenUrl).toBe("https://oauth2.googleapis.com/token");
    const form = new URLSearchParams(String(tokenInit.body));
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe("refresh-token");

    const [sendUrl, sendInit] = fetchMock.mock.calls[1];
    expect(sendUrl).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(sendInit.headers.authorization).toBe("Bearer at-1");
    const mime = decodeRaw(String(sendInit.body));
    expect(mime).toContain('From: "EVO TV" <evotv.sender@gmail.com>');
    expect(mime).toContain("To: v@example.com");
  });

  it("reuses a cached token for the next send", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { access_token: "at-1", expires_in: 3600 }))
      .mockResolvedValueOnce(json(200, { id: "m1" }))
      .mockResolvedValueOnce(json(200, { id: "m2" }));
    await sendViaGmail({ to: "a@example.com", subject: "1", html: "1" }, ENV);
    await sendViaGmail({ to: "b@example.com", subject: "2", html: "2" }, ENV);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("refreshes once and retries when Gmail answers 401", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { access_token: "stale", expires_in: 3600 }))
      .mockResolvedValueOnce(json(401, { error: { status: "UNAUTHENTICATED" } }))
      .mockResolvedValueOnce(json(200, { access_token: "fresh", expires_in: 3600 }))
      .mockResolvedValueOnce(json(200, { id: "m-retry" }));
    const result = await sendViaGmail({ to: "a@example.com", subject: "s", html: "h" }, ENV);
    expect(result.id).toBe("m-retry");
    expect(fetchMock.mock.calls[3][1].headers.authorization).toBe("Bearer fresh");
  });

  it("says to re-run the authorize script when the refresh token is revoked", async () => {
    fetchMock.mockResolvedValueOnce(json(400, { error: "invalid_grant" }));
    await expect(sendViaGmail({ to: "a@example.com", subject: "s", html: "h" }, ENV)).rejects.toThrow(
      /invalid_grant[\s\S]*email:authorize/,
    );
  });

  it("reports Gmail's refusal with its status and message", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { access_token: "at", expires_in: 3600 }))
      .mockResolvedValueOnce(json(429, { error: { status: "RESOURCE_EXHAUSTED", message: "Daily sending quota exceeded" } }));
    await expect(sendViaGmail({ to: "a@example.com", subject: "s", html: "h" }, ENV)).rejects.toThrow(
      "Gmail send failed (RESOURCE_EXHAUSTED): Daily sending quota exceeded",
    );
  });

  it("refuses to run without credentials, before any network call", async () => {
    await expect(sendViaGmail({ to: "a@example.com", subject: "s", html: "h" }, {})).rejects.toThrow(
      /not configured/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
