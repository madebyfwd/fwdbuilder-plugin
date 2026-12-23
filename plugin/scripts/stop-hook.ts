import { spawn } from "node:child_process";
import path from "node:path";
import { isSessionId, isTranscriptPath } from "../src/claude-code/paths.ts";
import { sendSignal } from "../src/signal.ts";
import { readStdin } from "../src/stdin.ts";
import type { SessionSignal } from "../src/contract.ts";
import { log } from "../src/state.ts";
import { hookCanPost, pauseLeft } from "../src/auth.ts";
import { startReread } from "../src/reread.ts";
import { afterUnsentStop } from "../src/signal-retry.ts";

// Stop hook: start a detached worker and return at once. Never writes to stdout, never blocks the stop.
async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  const at = new Date().toISOString();
  // Not connected or a refused token: nothing to do (spec §5.5). In the back-off after a failed post nothing is sent either, but
  // the stop is, once it is over (D-090).
  const canPost = hookCanPost();
  if (!canPost && pauseLeft() === null) return;
  try {
    const input = JSON.parse(await readStdin());
    const transcript = input?.transcript_path;
    const sessionId = input?.session_id;
    if (!isSessionId(sessionId)) throw new Error("bad or missing session_id");
    if (typeof transcript !== "string" || !isTranscriptPath(transcript)) throw new Error("transcript_path is not a Claude transcript");
    if (!canPost) return await afterUnsentStop(input, at);
    const worker = path.join(import.meta.dirname, "worker.ts");
    spawn(process.execPath, [worker, transcript, sessionId], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    // The folder has unsaved work: whose it is takes reading the transcript, too slow for a hook.
    const onSent = (s: SessionSignal) => { if (s.saved === false) startReread(input, at); };
    if ((await sendSignal(input, "stop hook signal", { at, onSent })) === "later") await afterUnsentStop(input, at);
  } catch (e) {
    log(`stop hook: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().finally(() => process.exit(0));
