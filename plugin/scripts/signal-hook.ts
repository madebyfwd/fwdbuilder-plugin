import "../src/cloud-proxy.ts";
import { sendSignal } from "../src/signal.ts";
import { readStdin } from "../src/stdin.ts";
import { log } from "../src/state.ts";
import { hookCanPost, pauseLeft } from "../src/auth.ts";
import { afterUnsent } from "../src/signal-retry.ts";
import { spawn } from "node:child_process";
import path from "node:path";

// Status hook: post a live session signal. Never writes to stdout (a UserPromptSubmit hook's stdout goes to Claude).
async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  const at = new Date().toISOString();
  // Not connected or a refused token: nothing to do (spec §5.5). In the back-off after a failed post nothing is sent
  // either, but a session start is sent once it is over.
  const canPost = hookCanPost();
  if (!canPost && pauseLeft() === null) return;
  try {
    const input = JSON.parse(await readStdin());
    if (!canPost || (await sendSignal(input, "signal hook", { at })) === "later") afterUnsent(input, at);
    // At a session start, look for sessions that stopped without their end reaching fwdbuilder (ended-sweep.ts).
    if (input?.hook_event_name === "SessionStart") {
      spawn(process.execPath, [path.join(import.meta.dirname, "ended-sweep.ts")], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    }
  } catch (e) {
    log(`signal hook: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().finally(() => process.exit(0));
