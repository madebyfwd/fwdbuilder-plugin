import { spawn } from "node:child_process";
import path from "node:path";
import { isSessionId, isTranscriptPath } from "./claude-code/paths.ts";
import { readWork, sessionSaved } from "./claude-code/work.ts";
import { isCloudSession, pauseLeft } from "./auth.ts";
import { sendSignal } from "./signal.ts";
import { readLastStatus } from "./state.ts";

// Reads a session's last reply again without waking it (D-093): when it is resumed, so one that stopped under an older plugin, or
// whose stop was lost, still says whether it waits for anything; and after a stop in a folder with unsaved files, to see whose they are.

export type Reread = { sessionId: string; transcriptPath: string; cwd: string; at: string };

const ROUNDS = 4;
/** After a restart of many sessions the first posts are the starts: these come after, spread out. */
const SETTLE_MS = 5_000, SPREAD_MS = 30_000;
const SEND_TIMEOUT_MS = 10_000;

const delayMs = (random: () => number): number => {
  const v = Number(process.env.FWDBUILDER_REREAD_DELAY_MS ?? NaN); // for tests
  return v >= 0 ? v : SETTLE_MS + random() * SPREAD_MS;
};

type Waiting = { sleep?: (ms: number) => Promise<void>; random?: () => number };

/** Sends what the last reply asks and whether the session's own work is saved. False when there is no reply to go by, or it moved on. */
export async function reread(r: Reread, { sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), random = Math.random }: Waiting = {}): Promise<boolean> {
  if (!isSessionId(r.sessionId) || !isTranscriptPath(r.transcriptPath)) return false;
  for (let round = 0; round < ROUNDS; round++) {
    const left = pauseLeft();
    if (left === null) return false; // not connected, or a refused token
    await sleep(left + delayMs(random));
    const last = readLastStatus(r.sessionId);
    if (last && last.status !== "idle" && Date.parse(last.at) > Date.parse(r.at)) return false;
    const work = readWork(r.transcriptPath);
    if (!work?.reply) return false;
    // The idle reminder may have come since; fwdbuilder takes nothing older than the last news it has.
    const at = last?.status === "idle" && last.at > r.at ? last.at : r.at;
    const input = { hook_event_name: "Stop", session_id: r.sessionId, transcript_path: r.transcriptPath, cwd: r.cwd, last_assistant_message: work.reply };
    const sent = await sendSignal(input, "reread", { at, timeoutMs: SEND_TIMEOUT_MS, reread: { saved: sessionSaved(r.cwd, work) } });
    if (sent !== "later") return sent === "sent";
  }
  return false;
}

/** Leaves it to a detached process. Only ids and paths go on its command line, never the reply. Not in the cloud: nothing outlives a hook there. */
export function startReread(input: unknown, at: string): void {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (isCloudSession() || !isSessionId(i.session_id) || typeof i.transcript_path !== "string") return;
  const r: Reread = { sessionId: i.session_id, transcriptPath: i.transcript_path, cwd: typeof i.cwd === "string" ? i.cwd : "", at };
  spawn(process.execPath, [path.join(import.meta.dirname, "../scripts/reread.ts"), JSON.stringify(r)], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}
