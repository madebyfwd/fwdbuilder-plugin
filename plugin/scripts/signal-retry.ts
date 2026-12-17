import "../src/cloud-proxy.ts";
import { retryStart } from "../src/signal-retry.ts";
import { log } from "../src/state.ts";

// Started by the signal hook, detached: sends a session start that didn't go through, once posts aren't paused.
async function main(): Promise<void> {
  try {
    await retryStart(JSON.parse(process.argv[2] ?? ""));
  } catch (e) {
    log(`signal retry: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().finally(() => process.exit(0));
