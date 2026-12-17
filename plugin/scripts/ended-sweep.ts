import "../src/cloud-proxy.ts";
import { isCloudSession, pauseLeft } from "../src/auth.ts";
import { sweepDue, sweepThisComputer } from "../src/ended-sweep.ts";
import { log, withLock } from "../src/state.ts";

// Started by the signal hook at a session start, detached. Waits for a restart of many sessions to settle, then sends the
// end of sessions this computer reported that no longer run (ended-sweep.ts).
const DELAY_MS = 2 * 60_000;

async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1" || isCloudSession() || pauseLeft() === null) return;
  if (!sweepDue()) return;
  const delay = Number(process.env.FWDBUILDER_SWEEP_DELAY_MS ?? DELAY_MS); // for tests
  await new Promise((r) => setTimeout(r, delay >= 0 ? delay : DELAY_MS));
  await withLock("ended-sweep", () => sweepThisComputer());
}

main().catch((e) => log(`ended sweep: ${e instanceof Error ? e.message : String(e)}`)).finally(() => process.exit(0));
