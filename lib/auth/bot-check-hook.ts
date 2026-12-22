import "server-only";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { BOT_CHECK_HEADER, BOT_CHECK_MESSAGES, verifyBotCheck } from "@/lib/bot-check";

/**
 * Creating an account needs a solved bot check (R68). Better Auth's rate limiter
 * has already run by the time this does.
 */
export async function requireBotCheck(path: string, header: string | null | undefined) {
  if (path !== "/sign-up/email") return;
  const result = await verifyBotCheck(header);
  if (result.ok) return;
  throw new APIError("FORBIDDEN", {
    status: "error",
    code: result.code,
    message: BOT_CHECK_MESSAGES[result.code],
  });
}

export const botCheckHook = createAuthMiddleware(async (ctx) => {
  await requireBotCheck(ctx.path, ctx.headers?.get(BOT_CHECK_HEADER));
});
