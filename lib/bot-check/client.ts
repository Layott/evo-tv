import { solveChallenge } from "altcha-lib";

export { BOT_CHECK_HEADER } from "./header";

/**
 * Fetches a challenge and solves it. Resolves with the value of the
 * `x-bot-check` header; each value is accepted once, so ask again per request.
 */
export async function solveBotCheck(baseUrl = ""): Promise<string> {
  const res = await fetch(`${baseUrl}/api/bot-check/challenge`, { cache: "no-store" });
  if (!res.ok) throw new Error("BOT_CHECK_UNAVAILABLE");
  const { data } = (await res.json()) as {
    data: {
      algorithm: "SHA-256";
      challenge: string;
      maxnumber: number;
      salt: string;
      signature: string;
    };
  };

  const solution = await solveChallenge(data.challenge, data.salt, data.algorithm, data.maxnumber)
    .promise;
  if (!solution) throw new Error("BOT_CHECK_UNSOLVED");

  return btoa(
    JSON.stringify({
      algorithm: data.algorithm,
      challenge: data.challenge,
      number: solution.number,
      salt: data.salt,
      signature: data.signature,
    }),
  );
}
