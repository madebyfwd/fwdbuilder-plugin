import "../src/cloud-proxy.ts";
import { sendSignal } from "../src/signal.ts";
import { readStdin } from "../src/stdin.ts";
import { log } from "../src/state.ts";
import { hookCanPost } from "../src/auth.ts";

// Status hook: post a live session signal. Never writes to stdout (a UserPromptSubmit hook's stdout goes to Claude).
async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  // Not connected, a refused token, or the back-off after a failed post: nothing to do (spec §5.5).
  if (!hookCanPost()) return;
  try {
    await sendSignal(JSON.parse(await readStdin()), "signal hook");
  } catch (e) {
    log(`signal hook: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().finally(() => process.exit(0));
