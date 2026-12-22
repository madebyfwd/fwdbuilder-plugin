import "../src/cloud-proxy.ts";
import { sendSignal } from "../src/signal.ts";
import { readStdin } from "../src/stdin.ts";
import { log } from "../src/state.ts";
import { hookCanPost, pauseLeft } from "../src/auth.ts";
import { afterUnsent } from "../src/signal-retry.ts";
import { claimContext } from "../src/claim.ts";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLAIM_COMMAND = `node "${fileURLToPath(new URL("./claim.ts", import.meta.url))}"`;
/** The hooks whose output Claude reads as added context. */
const CAN_TELL = ["UserPromptSubmit", "PostToolUse"];

// Status hook: post a live session signal. Writes to stdout (which Claude reads) only when another session
// has the roadmap item this one was started on, or took over the one it had (D-079).
async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  const at = new Date().toISOString();
  // Not connected or a refused token: nothing to do (spec §5.5). In the back-off after a failed post nothing is sent
  // either, but a session start is sent once it is over.
  const canPost = hookCanPost();
  if (!canPost && pauseLeft() === null) return;
  try {
    const input = JSON.parse(await readStdin());
    const onClaim: NonNullable<Parameters<typeof sendSignal>[2]>["onClaim"] = (notice, sessionId) => {
      if (!CAN_TELL.includes(input.hook_event_name)) return;
      const additionalContext = claimContext(notice, CLAIM_COMMAND, sessionId);
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: input.hook_event_name, additionalContext } }));
    };
    if (!canPost || (await sendSignal(input, "signal hook", { at, onClaim })) === "later") afterUnsent(input, at);
    // At a session start, look for sessions that stopped without their end reaching fwdbuilder (ended-sweep.ts).
    if (input?.hook_event_name === "SessionStart") {
      spawn(process.execPath, [path.join(import.meta.dirname, "ended-sweep.ts")], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    }
  } catch (e) {
    log(`signal hook: ${e instanceof Error ? e.message : String(e)}`);
  }
}

// Exit only once stdout is flushed (a pipe write can be asynchronous).
main().finally(() => process.stdout.write("", () => process.exit(0)));
