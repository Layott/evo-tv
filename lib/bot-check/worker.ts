import { findNumber } from "./solve";

self.onmessage = (event: MessageEvent<{ salt: string; challenge: string; maxnumber: number }>) => {
  const { salt, challenge, maxnumber } = event.data;
  self.postMessage(findNumber(salt, challenge, 0, maxnumber));
};
