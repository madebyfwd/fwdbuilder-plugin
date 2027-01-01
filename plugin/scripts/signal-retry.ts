import "../src/cloud-proxy.ts";
import { spawn } from "node:child_process";
import path from "node:path";
import { retryEnd, retryStart, retryStop } from "../src/signal-retry.ts";
import { closeMailbox } from "../src/mailbox.ts";
import { readStdin } from "../src/stdin.ts";
import { log } from "../src/state.ts";

// Started by the hooks, detached: sends a session start (in the arguments) or a stop (on stdin, D-090) that didn't go through, once
// posts aren't paused. A session's end always comes this way, on stdin (end-hook.ts). After a stop the worker runs too: the pause kept it from starting, or stopped it halfway.
async function main(): Promise<void> {
  try {
    if (process.argv[2]) return await retryStart(JSON.parse(process.argv[2]));
    const stop = JSON.parse(await readStdin());
    // Before anything else: after /clear Claude Code goes on in another session, which must not hear this one's messages (D-111).
    if (stop?.input?.hook_event_name === "SessionEnd") closeMailbox(stop.input.session_id, stop.at);
    if (stop?.input?.hook_event_name === "SessionEnd") return await retryEnd(stop);
    if (!(await retryStop(stop))) return;
    spawn(process.execPath, [path.join(import.meta.dirname, "worker.ts"), stop.input.transcript_path, stop.input.session_id], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch (e) {
    log(`signal retry: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().finally(() => process.exit(0));
