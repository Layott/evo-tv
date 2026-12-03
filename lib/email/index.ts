/**
 * Email, public surface. Import from `@/lib/email` and nothing deeper for
 * sending: `sendEmail` is the one door (see `./send.ts`). Message builders live
 * in `./messages`, `./templates` and `./layout` and may be imported directly.
 */
export {
  configuredEmailTransports,
  isEmailConfigured,
  sendEmail,
  type SendEmailParams,
} from "./send";
