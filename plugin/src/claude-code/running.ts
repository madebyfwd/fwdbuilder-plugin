import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Which Claude Code sessions are running on this computer. Claude Code keeps one small file per running session in
// ~/.claude/sessions/<pid>.json, holding its pid and session id; the file can outlive a crash, so the pid is checked too.

const sessionsDir = (): string => process.env.FWDBUILDER_CLAUDE_SESSIONS_DIR ?? path.join(os.homedir(), ".claude", "sessions");

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === "EPERM"; // there, but not ours to signal
  }
};

/** Ids of the sessions running now; null when that can't be known (no folder, or no session file in it). */
export function runningSessionIds(dir: string = sessionsDir()): Set<string> | null {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n));
  } catch {
    return null;
  }
  if (names.length === 0) return null;
  const ids = new Set<string>();
  for (const n of names) {
    try {
      const s = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"));
      if (Number.isInteger(s?.pid) && s.pid > 0 && typeof s.sessionId === "string" && alive(s.pid)) ids.add(s.sessionId);
    } catch {}
  }
  return ids;
}

const CWD = /"cwd":("(?:[^"\\]|\\.)*")/;
const HEAD_BYTES = 256 * 1024;

/** The folder the session was started in, from the first transcript line that says it; null when none does. */
export function transcriptCwd(transcriptPath: string): string | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(transcriptPath, "r");
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
    const m = CWD.exec(buf.subarray(0, n).toString("utf8"));
    const cwd = m ? JSON.parse(m[1]) : null;
    return typeof cwd === "string" && cwd ? cwd : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
