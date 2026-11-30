import { closeSync, fstatSync, openSync, readSync } from "node:fs";

/** claude.ai session ids, as in `https://claude.ai/code/session_01Cj…`. */
const SESSION = /^session_[A-Za-z0-9]{8,64}$/;
/** Claude Code writes `{"type":"bridge-session",…,"bridgeSessionId":"cse_01Cj…"}` into the transcript while Remote Control is on. */
const BRIDGE = /"type":"bridge-session"[^\n]*?"bridgeSessionId":"cse_([A-Za-z0-9]{8,64})"/g;
/** Only the transcript's tail is read on the hook path: bridge entries repeat often, and transcripts reach many MB. */
export const TAIL_BYTES = 256 * 1024;

export function tail(file: string, bytes: number): string {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    return buf.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/**
 * The claude.ai id of a session running with Remote Control, so fwdbuilder can link to it; null when it has none.
 * Neither source is documented by Claude Code, so both are checked strictly and anything else gives null:
 * the `CLAUDE_CODE_BRIDGE_SESSION_ID` variable (`session_…`) when the hook has it, else the newest bridge entry in the
 * transcript's tail (`cse_X`, the same session as `session_X`).
 */
export function remoteSessionId(transcriptPath: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const fromEnv = env.CLAUDE_CODE_BRIDGE_SESSION_ID;
  if (fromEnv && SESSION.test(fromEnv)) return fromEnv;
  try {
    const last = [...tail(transcriptPath, TAIL_BYTES).matchAll(BRIDGE)].at(-1)?.[1];
    return last ? `session_${last}` : null;
  } catch {
    return null;
  }
}
