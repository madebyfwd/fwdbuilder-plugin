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
/** An end's first try comes sooner: the list should soon say the session is closed. */
const END_SPREAD_MS = 5_000;

const spreadMs = (most = SPREAD_MS): number => {
  const v = Number(process.env.FWDBUILDER_RETRY_SPREAD_MS ?? NaN); // for tests
  return v >= 0 ? v : most;
};

/** A stop or an end to send: what the hook was given, and when it was. */
export type StopToRetry = { input: Record<string, unknown>; at: string };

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
 * Sends a stop that didn't get through, once posts aren't paused: without it fwdbuilder doesn't know what the last reply asks, or
 * that it asks nothing. Stops when it is sent, when the person wrote, the session worked again or ended (each clears `unsentStop`),
 * or after a few rounds. True when it was sent.
 */
export async function retryStop({ input, at }: StopToRetry, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random }: Waiting = {}): Promise<boolean> {
  if (!isSessionId(input.session_id)) return false;
  for (let round = 0; round < RETRY_ROUNDS; round++) {
    const left = pauseLeft();
    if (left === null) return false;
    await sleep(left + 1 + random() * spreadMs());
    const last = readLastStatus(input.session_id);
    if (last?.unsentStop !== at) return false;
    // Claude Code's idle reminder may have got through meanwhile, and fwdbuilder takes nothing older than the last news it has.
    const asOf = last.status === "idle" && last.at > at ? last.at : at;
    const sent = await sendSignal(input, "stop retry", { at: asOf, timeoutMs: RETRY_TIMEOUT_MS });
    if (sent !== "later") return sent === "sent";
  }
  return false;
}

/**
 * Sends a session's end, for the end hook, which can't wait for an answer (end-hook.ts). Noted on this computer first, so that the
 * sweep sends it if this doesn't. Stops when it is sent, when the session was opened again, or after a few rounds.
 */
export async function retryEnd({ input, at }: StopToRetry, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random }: Waiting = {}): Promise<void> {
  if (!isSessionId(input.session_id) || pauseLeft() === null) return;
  const before = readLastStatus(input.session_id);
  if (before && Date.parse(before.at) > Date.parse(at)) return;
  afterUnsent(input, at);
  for (let round = 0; round < RETRY_ROUNDS; round++) {
    const left = pauseLeft();
    if (left === null) return;
    await sleep(left + 1 + random() * spreadMs(round ? undefined : END_SPREAD_MS));
    const last = readLastStatus(input.session_id);
    if (!last?.unsent || last.at !== at) return;
    if ((await sendSignal(input, "end hook", { at, timeoutMs: RETRY_TIMEOUT_MS })) !== "later") return;
  }
}

/**
 * For the stop hook, after a stop that didn't get through but may later: notes it, and leaves it to a detached process. The reply
 * goes there through a pipe, never through a file or the command line. In a cloud session nothing is retried (see afterUnsent).
 */
export function afterUnsentStop(input: unknown, at: string): Promise<void> {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (!isSessionId(i.session_id) || isCloudSession()) return Promise.resolve();
  writeLastStatus(i.session_id, { status: "idle", at, prompted: false, ...readLastStatus(i.session_id), unsentStop: at });
  const stop: StopToRetry = { at, input: Object.fromEntries(["hook_event_name", "session_id", "transcript_path", "cwd", "last_assistant_message"].map((k) => [k, i[k]])) };
  const child = spawn(process.execPath, [path.join(import.meta.dirname, "../scripts/signal-retry.ts")], { detached: true, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
  child.unref();
  return new Promise((done) => {
    child.on("error", () => done());
    child.stdin.on("error", () => done());
    child.stdin.end(JSON.stringify(stop), () => done());
  });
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
    // The person answered: a stop still to be sent is old news.
    if (item || last?.unsentStop) writeLastStatus(i.session_id, { status: "idle", at, prompted: false, ...last, ...(item ? { item: { ...item, at } } : {}), unsentStop: undefined });
    return;
  }
  if (isCloudSession()) return;
  if (i.hook_event_name === "PostToolUse") {
    // Claude works again without the person having written (a background task finished): the stop is old news too.
    const last = readLastStatus(i.session_id);
    if (last?.unsentStop) writeLastStatus(i.session_id, { ...last, unsentStop: undefined });
  } else if (i.hook_event_name === "SessionEnd") {
    // unsent: the sweep at a later session start sends it (ended-sweep.ts).
    const last = readLastStatus(i.session_id);
    writeLastStatus(i.session_id, { ...last, status: "ended", at, prompted: last?.prompted ?? false, unsent: true, unsentStop: undefined });
  } else if (i.hook_event_name === "SessionStart" && typeof i.transcript_path === "string") {
    const start: StartToRetry = { sessionId: i.session_id, transcriptPath: i.transcript_path, cwd: typeof i.cwd === "string" ? i.cwd : "", at };
    const script = path.join(import.meta.dirname, "../scripts/signal-retry.ts");
    spawn(process.execPath, [script, JSON.stringify(start)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  }
}
