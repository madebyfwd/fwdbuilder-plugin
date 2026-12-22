import { spawn } from "node:child_process";
import path from "node:path";
import { isSessionId } from "./claude-code/paths.ts";
import { isCloudSession, pauseLeft } from "./auth.ts";
import { promptItem, sendSignal } from "./signal.ts";
import { readLastStatus, writeLastStatus } from "./state.ts";

// A session says which plugin it runs when it starts, then nothing until the person uses it. When many sessions start at
// once, one that times out pauses the posts of all of them for a minute, so the app kept showing the version from before
// the restart. A start that didn't go through is sent again from the background once the pause is over.

/** A session start to send again: what its signal is built from, and when it started. */
export type StartToRetry = { sessionId: string; transcriptPath: string; cwd: string; at: string };

export const RETRY_ROUNDS = 4;
/** Sessions that started together try again spread over this long, so they don't all arrive at once again. */
const SPREAD_MS = 30_000;
/** Nobody waits for the background, so it gives the server longer than a hook can. */
const RETRY_TIMEOUT_MS = 10_000;

const spreadMs = (): number => {
  const v = Number(process.env.FWDBUILDER_RETRY_SPREAD_MS ?? NaN); // for tests
  return v >= 0 ? v : SPREAD_MS;
};

type Waiting = { sleep?: (ms: number) => Promise<void>; random?: () => number };

/** Sends the start once posts aren't paused. Stops when it is sent, when the session said something newer, or after a few rounds. */
export async function retryStart(s: StartToRetry, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random }: Waiting = {}): Promise<void> {
  const input = { hook_event_name: "SessionStart", session_id: s.sessionId, transcript_path: s.transcriptPath, cwd: s.cwd };
  for (let round = 0; round < RETRY_ROUNDS; round++) {
    const left = pauseLeft();
    if (left === null) return; // not connected, or a refused token
    await sleep(left + 1 + random() * spreadMs());
    const last = readLastStatus(s.sessionId);
    if (last && Date.parse(last.at) > Date.parse(s.at)) return;
    if ((await sendSignal(input, "signal retry", { at: s.at, timeoutMs: RETRY_TIMEOUT_MS })) !== "later") return;
  }
}

/**
 * For the signal hook, after a signal that didn't go through but may later (posts paused, no answer in time). A start is sent again from a
 * detached process; an end is noted on this computer, so that a start still waiting doesn't show the session as open, and sent by the next
 * sweep (ended-sweep.ts).
 * A prompt's roadmap item is noted, and goes with the session's next signals (sendSignal), in the cloud too.
 * In a cloud session the pause mostly means no accepted key (D-066), so nothing is retried there.
 */
export function afterUnsent(input: unknown, at: string): void {
  if (!input || typeof input !== "object") return;
  const i = input as Record<string, unknown>;
  if (!isSessionId(i.session_id)) return;
  if (i.hook_event_name === "UserPromptSubmit") {
    const item = typeof i.prompt === "string" ? promptItem(i.prompt) : null;
    const last = readLastStatus(i.session_id);
    if (item) writeLastStatus(i.session_id, { status: "idle", at, prompted: false, ...last, item: { ...item, at } });
    return;
  }
  if (isCloudSession()) return;
  if (i.hook_event_name === "SessionEnd") {
    // unsent: the sweep at a later session start sends it (ended-sweep.ts).
    const last = readLastStatus(i.session_id);
    writeLastStatus(i.session_id, { ...last, status: "ended", at, prompted: last?.prompted ?? false, unsent: true });
  } else if (i.hook_event_name === "SessionStart" && typeof i.transcript_path === "string") {
    const start: StartToRetry = { sessionId: i.session_id, transcriptPath: i.transcript_path, cwd: typeof i.cwd === "string" ? i.cwd : "", at };
    const script = path.join(import.meta.dirname, "../scripts/signal-retry.ts");
    spawn(process.execPath, [script, JSON.stringify(start)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  }
}
