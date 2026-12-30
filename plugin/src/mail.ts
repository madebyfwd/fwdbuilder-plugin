import type { FwdApi } from "./api.ts";
import { ApiUnavailable } from "./api.ts";
import { deliver, forgetRead, mailboxes } from "./mailbox.ts";
import { log } from "./state.ts";

// One process per computer asks fwdbuilder what the person typed for its waiting sessions (D-111), for as long as one waits.

const TROUBLE_MS = 45_000;
const OFTEN_MS = 5_000, SELDOM_MS = 20_000;
/** After this long with no message and no new session waiting, it asks less often. */
const CALM_MS = 60 * 60_000;

/** One round. `on`: there is still something to do. */
export async function mailRound(api: Pick<FwdApi, "sessionMail">): Promise<{ on: boolean; news: boolean }> {
  const p = mailboxes();
  if (!p.sessions.length && !p.read.length) return { on: false, news: false };
  const messages = await api.sessionMail(p);
  forgetRead(p.read.map((r) => r.id));
  for (const m of messages) deliver(m);
  return { on: true, news: messages.length > 0 || p.read.length > 0 };
}

/** Asks until no session waits. `touch` keeps the lock that makes it the only one. */
export async function runMail(api: Pick<FwdApi, "sessionMail">, touch: () => boolean, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), clock = Date.now): Promise<void> {
  let calmSince = clock(), waiting = "";
  for (;;) {
    // The computer slept, and another process does this now.
    if (!touch()) return;
    let trouble = false;
    try {
      const r = await mailRound(api);
      if (!r.on) return;
      const now = mailboxes().sessions.join();
      if (r.news || now !== waiting) calmSince = clock();
      waiting = now;
    } catch (e) {
      trouble = true;
      // Not connected or a refused token: nothing to ask.
      if (e instanceof ApiUnavailable && e.reason !== "backoff") return;
      if (!(e instanceof ApiUnavailable)) log(`mail: ${e instanceof Error ? e.message : String(e)}`);
    }
    // The network is gone, or the server is busy or going live: this loop waits by itself, and leaves the other posts alone.
    await sleep(trouble ? TROUBLE_MS : clock() - calmSince < CALM_MS ? OFTEN_MS : SELDOM_MS);
  }
}
