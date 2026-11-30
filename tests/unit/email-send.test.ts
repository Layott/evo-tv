import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gmail = vi.hoisted(() => ({ configured: false, send: vi.fn() }));
const smtp = vi.hoisted(() => ({ configured: false, send: vi.fn() }));

vi.mock("@/lib/email/gmail", () => ({
  isGmailConfigured: () => gmail.configured,
  sendViaGmail: gmail.send,
}));
vi.mock("@/lib/email/smtp", () => ({
  isSmtpConfigured: () => smtp.configured,
  sendViaSmtp: smtp.send,
}));

import { configuredEmailTransports, isEmailConfigured, sendEmail } from "@/lib/email";

const MSG = { to: "viewer@example.com", subject: "Your code", text: "Code 123456", html: "<p>123456</p>" };

describe("sendEmail, the one door", () => {
  let logs: string[];

  beforeEach(() => {
    gmail.configured = false;
    smtp.configured = false;
    gmail.send.mockReset();
    smtp.send.mockReset();
    logs = [];
    for (const level of ["log", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((line: unknown) => {
        logs.push(String(line));
      });
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("tries Gmail first and stops there when it accepts", async () => {
    gmail.configured = true;
    smtp.configured = true;
    gmail.send.mockResolvedValue({ id: "g-1" });

    await expect(sendEmail(MSG)).resolves.toEqual({ id: "g-1", via: "gmail" });
    expect(smtp.send).not.toHaveBeenCalled();
    expect(configuredEmailTransports()).toEqual(["gmail", "smtp"]);
  });

  it("passes replyTo through to the transport", async () => {
    gmail.configured = true;
    gmail.send.mockResolvedValue({ id: "g-2" });
    await sendEmail({ ...MSG, replyTo: "visitor@example.com" });
    expect(gmail.send).toHaveBeenCalledWith(expect.objectContaining({ replyTo: "visitor@example.com" }));
  });

  it("falls through to SMTP when Gmail fails, and logs the Gmail failure", async () => {
    gmail.configured = true;
    smtp.configured = true;
    gmail.send.mockRejectedValue(new Error("Gmail refused the refresh token (invalid_grant)"));
    smtp.send.mockResolvedValue(undefined);

    const result = await sendEmail(MSG);
    expect(result.via).toBe("smtp");
    expect(logs.some((l) => l.includes("email.send.failed") && l.includes("invalid_grant"))).toBe(true);
  });

  it("throws when every configured transport fails", async () => {
    gmail.configured = true;
    gmail.send.mockRejectedValue(new Error("Gmail send failed (RESOURCE_EXHAUSTED)"));
    await expect(sendEmail(MSG)).rejects.toThrow("Email send failed: Gmail send failed (RESOURCE_EXHAUSTED)");
  });

  it("with nothing configured, logs instead of sending, and is not configured", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(isEmailConfigured()).toBe(false);
    const result = await sendEmail(MSG);
    expect(result.via).toBe("console");
    expect(logs.some((l) => l.includes("email.send.console_fallback") && l.includes("Code 123456"))).toBe(true);
  });

  it("in production, the not-configured log carries no message body (codes stay out of logs)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await sendEmail(MSG);
    expect(logs.some((l) => l.includes("email.not_configured"))).toBe(true);
    expect(logs.some((l) => l.includes("123456"))).toBe(false);
  });
});
