import { spawn } from "node:child_process";
import path from "node:path";
import { isSessionId, isTranscriptPath } from "../src/claude-code/paths.ts";
import { sendSignal } from "../src/signal.ts";
import { readStdin } from "../src/stdin.ts";
import { log } from "../src/state.ts";
import { hookCanPost } from "../src/auth.ts";

// Stop hook: start a detached worker and return at once. Never writes to stdout, never blocks the stop.
async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  // Not connected, a refused token, or the back-off after a failed post: nothing to do (spec §5.5).
  if (!hookCanPost()) return;
  try {
    const input = JSON.parse(await readStdin());
    const transcript = input?.transcript_path;
    const sessionId = input?.session_id;
    if (!isSessionId(sessionId)) throw new Error("bad or missing session_id");
    if (typeof transcript !== "string" || !isTranscriptPath(transcript)) throw new Error("transcript_path is not a Claude transcript");
    const worker = path.join(import.meta.dirname, "worker.ts");
    spawn(process.execPath, [worker, transcript, sessionId], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    await sendSignal(input, "stop hook signal");
  } catch (e) {
    log(`stop hook: ${e instanceof Error ? e.message : String(e)}`);
  }
}

main().finally(() => process.exit(0));
