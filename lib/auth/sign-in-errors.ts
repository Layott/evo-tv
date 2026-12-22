/** Every sentence the sign-in screen can show for a refusal, by code (R44). */
const SENTENCES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password do not match.",
  INVALID_EMAIL: "Enter a valid email.",
  TERMS_REQUIRED: "Accept the Terms and Privacy Policy to create an account.",
  VALIDATION_FAILED: "Enter a valid email.",
  USER_ALREADY_EXISTS: "That email already has an account. Sign in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "That email already has an account. Sign in instead.",
  PASSWORD_TOO_SHORT: "Use a password of at least 8 characters.",
  PASSWORD_TOO_LONG: "That password is too long.",
  RATE_LIMITED: "Too many tries. Wait a minute, then try again.",
  BOT_CHECK_REQUIRED: "We could not check that you are not a bot. Try again.",
  BOT_CHECK_FAILED: "We could not check that you are not a bot. Try again.",
  EMAIL_NOT_VERIFIED: "Verify your email first. Enter the code we sent you.",
  CODE_JUST_SENT: "We just sent a code. Wait 30 seconds, then ask again.",
  INVALID_OTP: "That code is not right. Check it and try again.",
  OTP_EXPIRED: "That code has expired. Request a new one.",
  TOO_MANY_ATTEMPTS: "Too many wrong codes. Request a new one.",
};

const FALLBACK = "That did not work. Try again in a moment.";

export function signInErrorMessage(error: { code?: string; status?: number }): string {
  // Better Auth's own rate limiter answers 429 with no code.
  if (error.status === 429) return SENTENCES.RATE_LIMITED;
  return (error.code && SENTENCES[error.code]) || FALLBACK;
}
