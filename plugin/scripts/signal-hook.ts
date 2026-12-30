import "../src/cloud-proxy.ts";
import { isSessionId } from "../src/claude-code/paths.ts";
import { sendSignal } from "../src/signal.ts";
import { readStdin } from "../src/stdin.ts";
import { log, readLastStatus, writeLastStatus } from "../src/state.ts";
import { changesRepo, needsStartReminder, startContext } from "../src/start-item.ts";
import { hookCanPost, isCloudSession, pauseLeft } from "../src/auth.ts";
import { afterUnsent } from "../src/signal-retry.ts";
import { startReread } from "../src/reread.ts";
import { turnStarts } from "../src/mailbox.ts";
import { agentContext, promptAgent } from "../src/agent.ts";
import { claimContext } from "../src/claim.ts";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLAIM_COMMAND = `node "${fileURLToPath(new URL("./claim.ts", import.meta.url))}"`;
const AGENT_COMMAND = `node "${fileURLToPath(new URL("./agent.ts", import.meta.url))}"`;
const START_COMMAND = `node "${fileURLToPath(new URL("./start-item.ts", import.meta.url))}"`;
/** The hooks whose output Claude reads as added context. */
const CAN_TELL = ["UserPromptSubmit", "PostToolUse"];

// Status hook: post a live session signal. Writes to stdout (which Claude reads) only when another session
// has the roadmap item this one was started on, or took over the one it had (D-079), when it changes a file without a roadmap item (D-099), and in a scheduled run of an agent (D-084).
async function main(): Promise<void> {
  if (process.env.FWDBUILDER_EXTRACTING === "1") return;
  const at = new Date().toISOString();
  // Not connected or a refused token: nothing to do (spec §5.5). In the back-off after a failed post nothing is sent
  // either, but a session start is sent once it is over.
  const canPost = hookCanPost();
  if (!canPost && pauseLeft() === null) return;
  // Claude Code reads one JSON answer per hook, so everything to tell is written together at the end.
  const tell: string[] = [];
  let event = "";
  try {
    const input = JSON.parse(await readStdin());
    event = input?.hook_event_name ?? "";
    // The person writes here: what they type on the Sessions page waits for the next stop (D-111).
    if (event === "UserPromptSubmit" || event === "SessionStart") turnStarts(input);
    // A scheduled run of an agent (D-084): always in the cloud. Told whatever happens to the signal; the command itself says when to stop.
    const agentId = event === "UserPromptSubmit" && isCloudSession() ? promptAgent(input.prompt) : null;
    if (agentId && isSessionId(input.session_id)) tell.push(agentContext(agentId, AGENT_COMMAND, input.session_id));
    const onClaim: NonNullable<Parameters<typeof sendSignal>[2]>["onClaim"] = (notice, sessionId) => {
      if (!CAN_TELL.includes(input.hook_event_name)) return;
      tell.push(claimContext(notice, CLAIM_COMMAND, sessionId));
    };
    if (!canPost || (await sendSignal(input, "signal hook", { at, onClaim })) === "later") afterUnsent(input, at);
    // The first change of a session with no roadmap item (D-099). Only from what the status file says: no request of its own.
    const last = canPost && event === "PostToolUse" && !tell.length ? readLastStatus(input.session_id) : null;
    if (last && needsStartReminder(last) && changesRepo(input)) {
      writeLastStatus(input.session_id, { ...last, reminded: true });
      tell.push(startContext(START_COMMAND, input.session_id));
    }
    // At a session start, look for sessions that stopped without their end reaching fwdbuilder (ended-sweep.ts).
    if (input?.hook_event_name === "SessionStart") {
      // Picked up again: what its last reply asks may never have been said (an older plugin, a lost stop).
      if (input.source === "resume") startReread(input, at);
      spawn(process.execPath, [path.join(import.meta.dirname, "ended-sweep.ts")], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    }
  } catch (e) {
    log(`signal hook: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (tell.length) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: tell.join("\n") } }));
}

// Exit only once stdout is flushed (a pipe write can be asynchronous).
main().finally(() => process.stdout.write("", () => process.exit(0)));
