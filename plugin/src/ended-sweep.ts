import path from "node:path";
import { listSessionFiles, type SessionFile } from "./claude-code/sessions.ts";
import { projectsDir } from "./claude-code/paths.ts";
import { runningSessionIds, transcriptCwd } from "./claude-code/running.ts";
import { sendSignal } from "./signal.ts";
import { fwdHome, readLastStatus } from "./state.ts";
import fs from "node:fs";

// A session closed without its end reaching fwdbuilder (posts paused, the terminal killed) stayed on the list for good:
// fwdbuilder keeps a session that waits on the person until it hears it ended. This finds the sessions this computer
// reported that no longer run, and sends their end through the usual signal.

/** At most this many ends per sweep; the next session start sends the rest. */
export const SWEEP_MAX = 10;
/** A transcript written this recently may belong to a session being restarted: left for the next sweep. */
const QUIET_MS = 2 * 60_000;
/** Status files go after 7 days (cleanupStatusFiles), so older sessions can't be told apart. */
const LOOK_BACK_MS = 7 * 24 * 60 * 60_000;
const SEND_TIMEOUT_MS = 10_000;

export type SendEnd = (input: Record<string, string>, at: string) => Promise<"sent" | "later" | "no">;

const sendEnd: SendEnd = (input, at) => sendSignal(input, "ended sweep", { at, timeoutMs: SEND_TIMEOUT_MS });

export async function sweepEnded(o: { files: SessionFile[]; running: Set<string> | null; now?: number; send?: SendEnd }): Promise<void> {
  const { running } = o;
  if (!running) return;
  const now = o.now ?? Date.now();
  const send = o.send ?? sendEnd;
  let sent = 0;
  for (const f of [...o.files].sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    if (sent >= SWEEP_MAX) return;
    if (now - f.mtimeMs > LOOK_BACK_MS || running.has(f.externalId)) continue;
    const last = readLastStatus(f.externalId);
    if (!last || (last.status === "ended" && !last.unsent)) continue;
    if (!last.unsent && now - f.mtimeMs < QUIET_MS) continue;
    const lastAt = Date.parse(last.at) || 0;
    const at = new Date(last.unsent ? lastAt : Math.max(f.mtimeMs, lastAt + 1)).toISOString();
    const cwd = last.cwd ?? transcriptCwd(f.path) ?? "";
    const answer = await send({ hook_event_name: "SessionEnd", session_id: f.externalId, transcript_path: f.path, cwd }, at);
    if (answer === "later") return;
    sent++;
  }
}

const THROTTLE_MS = 10 * 60_000;
const stampFile = () => path.join(fwdHome(), "ended-sweep-at.txt");

/** At most one sweep every 10 minutes on this computer. True when this one may run (and it is noted). */
export function sweepDue(now = Date.now()): boolean {
  try {
    const last = Date.parse(fs.readFileSync(stampFile(), "utf8").trim());
    if (now - last < THROTTLE_MS && now >= last) return false;
  } catch {}
  try {
    fs.writeFileSync(stampFile(), new Date(now).toISOString(), { mode: 0o600 });
  } catch {}
  return true;
}

/** What the sweep script runs, after its wait: the transcripts and running sessions of this computer. */
export const sweepThisComputer = (): Promise<void> =>
  sweepEnded({ files: listSessionFiles(projectsDir()), running: runningSessionIds() });
