import { closeSync, fstatSync, openSync, readSync, statSync } from "node:fs";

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

export type RemoteState = { state: "on" | "off" | null; sessionId: string | null };

const UNKNOWN: RemoteState = { state: null, sessionId: null };
const OFF: RemoteState = { state: "off", sessionId: null };
const CSE = /^cse_([A-Za-z0-9]{8,64})$/;
const URL_ID = /^https:\/\/claude\.ai\/code\/(session_[A-Za-z0-9]{8,64})$/;
const DISCONNECTED = "<local-command-stdout>Remote Control disconnected.</local-command-stdout>";
/** Only lines holding one of these are parsed; the rest of the tail is skipped cheaply. */
const HINTS = ["bridge-session", "remote_session_change", DISCONNECTED];

/** What one transcript line says about Remote Control; undefined when it says nothing, UNKNOWN for a marker we can't read. */
function markerOf(line: string): RemoteState | undefined {
  if (!HINTS.some((h) => line.includes(h))) return undefined;
  let o: unknown;
  try { o = JSON.parse(line); } catch { return undefined; }
  if (!o || typeof o !== "object") return undefined;
  const e = o as Record<string, unknown>;
  if (e.type === "bridge-session") {
    const m = typeof e.bridgeSessionId === "string" ? CSE.exec(e.bridgeSessionId) : null;
    return m ? { state: "on", sessionId: `session_${m[1]}` } : UNKNOWN; // a marker in a shape we don't know: stop, don't guess
  }
  if (e.type === "attachment" && e.attachment && typeof e.attachment === "object") {
    const a = e.attachment as Record<string, unknown>;
    if (a.type !== "remote_session_change") return undefined;
    if (a.url === null) return OFF;
    const m = typeof a.url === "string" ? URL_ID.exec(a.url) : null;
    return m ? { state: "on", sessionId: m[1] } : UNKNOWN;
  }
  if (e.type === "system" && e.subtype === "local_command" && typeof e.content === "string" && e.content.includes(DISCONNECTED)) return OFF;
  return undefined;
}

/**
 * Whether the session has Remote Control on, read from the newest marker Claude Code wrote in the transcript's tail:
 * a bridge line or a connect attachment means on (with the claude.ai id), the disconnect output or an attachment with
 * no url means off. None of this is documented by Claude Code, so only whole lines of the right type count and anything
 * else is "don't know", and so is a marker in a shape we don't recognise (never an older marker behind it). The
 * `CLAUDE_CODE_BRIDGE_SESSION_ID` variable isn't used: it may outlive a disconnect, and bridge lines come about once a turn.
 */
export function remoteState(transcriptPath: string): RemoteState {
  let lines: string[];
  try {
    lines = tail(transcriptPath, TAIL_BYTES).split("\n");
    if (statSync(transcriptPath).size > TAIL_BYTES) lines.shift(); // cut mid-line
  } catch {
    return UNKNOWN;
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = markerOf(lines[i]);
    if (m) return m;
  }
  return UNKNOWN;
}

/** The claude.ai id of a session running with Remote Control, so fwdbuilder can link to it; null when it has none. */
export function remoteSessionId(transcriptPath: string): string | null {
  return remoteState(transcriptPath).sessionId;
}

/**
 * In a Claude Code cloud session (D-065) the session is on claude.ai by nature: CLAUDE_CODE_REMOTE_SESSION_ID holds its
 * id as `cse_…`, the same id claude.ai links as `session_…`. Null outside a cloud session or when the id isn't that shape.
 */
export function cloudRemoteState(env: Record<string, string | undefined> = process.env): RemoteState | null {
  if (env.CLAUDE_CODE_REMOTE !== "true") return null;
  const m = CSE.exec(env.CLAUDE_CODE_REMOTE_SESSION_ID ?? "");
  return m ? { state: "on", sessionId: `session_${m[1]}` } : null;
}
