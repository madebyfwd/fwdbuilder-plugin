import type { Placement, SessionSignal, SignalStatus } from "./contract.ts";
import { gitBranch, gitPlacement } from "./claude-code/git.ts";
import { isSessionId, isTranscriptPathForSignal } from "./claude-code/paths.ts";
import { cloudRemoteState, remoteState, type RemoteState } from "./claude-code/remote.ts";
import { sessionName } from "./claude-code/name.ts";
import { ApiUnavailable, createApi, mayWorkLater } from "./api.ts";
import { cleanupStatusFiles, log, readLastStatus, rememberRepo, writeLastStatus } from "./state.ts";
import { scrub } from "./scrub.ts";
import { firstLine } from "./first-line.ts";
import { stripHomePaths } from "./paths.ts";
import { pluginVersion } from "./version.ts";

const STATUS: Record<string, SignalStatus> = {
  SessionStart: "idle",
  UserPromptSubmit: "running",
  Notification: "waiting", // idle_prompt is handled below
  PostToolUse: "running", // a tool ran, so any permission prompt was answered; sent only when the last status was not running, or every 10 min
  Stop: "idle",
  SessionEnd: "ended",
};
const MARKER = /^fwdbuilder item: ([0-9a-f-]{36})\s*$/m;
/** Same cap as workingOn: a short label, never prompt text. */
const LABEL_MAX = 80;
const label = (s: string): string => stripHomePaths(scrub(s)).slice(0, LABEL_MAX);
const PANE_UUID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;

/**
 * The iTerm2 pane a session runs in (D-033): iTerm2 sets ITERM_SESSION_ID to "w0t1p0:<UUID>" in each pane, and hooks
 * inherit it. Only the UUID is sent; the part before the colon is the pane's place, which changes when tabs move.
 * Null outside iTerm2 or when it isn't that shape.
 */
export function itermPane(env: Record<string, string | undefined> = process.env): string | null {
  const id = env.ITERM_SESSION_ID?.split(":").at(-1)?.trim() ?? "";
  return PANE_UUID.test(id) ? id.toUpperCase() : null;
}

/** A session that keeps working says so again this often. */
const RUNNING_AGAIN_MS = 10 * 60_000;

/** Hooks have 5 s in all; each git call on the hook path gets 1 s. */
export const HOOK_GIT_TIMEOUT_MS = 1000;

/** Turns a Claude Code hook payload into a status signal, or null when it is not one we send. */
export function signalFromHook(
  input: unknown,
  placementOf: (cwd: string) => Placement = (cwd) => gitPlacement(cwd, HOOK_GIT_TIMEOUT_MS),
  branchOf: (cwd: string) => string | null = (cwd) => gitBranch(cwd, HOOK_GIT_TIMEOUT_MS),
  now: () => Date = () => new Date(),
  firstPrompt = true,
  remoteOf: (transcriptPath: string) => RemoteState = (p) => cloudRemoteState() ?? remoteState(p),
  nameOf: (transcriptPath: string) => string | null = sessionName,
  paneOf: () => string | null = itermPane,
): SessionSignal | null {
  if (!input || typeof input !== "object") return null;
  const i = input as Record<string, unknown>;
  const event = typeof i.hook_event_name === "string" ? i.hook_event_name : "";
  let status = Object.hasOwn(STATUS, event) ? STATUS[event] : undefined;
  if (event === "Notification" && i.notification_type === "idle_prompt") status = "idle";
  if (!status) return null;
  if (!isSessionId(i.session_id)) return null;
  if (typeof i.transcript_path !== "string" || !isTranscriptPathForSignal(i.transcript_path)) return null;
  const cwd = typeof i.cwd === "string" ? i.cwd : "";

  let workingOn: string | null = null;
  let linkItemId: string | null = null;
  if (event === "UserPromptSubmit" && typeof i.prompt === "string") {
    linkItemId = [...i.prompt.matchAll(new RegExp(MARKER.source, "gm"))].at(-1)?.[1] ?? null;
    // Only the session's first prompt says what it is about; later prompts are not sent.
    // The person's own words first, else what they pasted; never a tag Claude Code wraps around a paste (firstLine).
    const line = firstPrompt ? firstLine(i.prompt) : null;
    workingOn = line ? label(line) : null;
  }
  const branch = branchOf(cwd);
  const name = nameOf(i.transcript_path);
  const remote = remoteOf(i.transcript_path);
  return {
    externalId: i.session_id,
    status,
    at: now().toISOString(),
    placement: placementOf(cwd),
    branch: branch == null ? null : stripHomePaths(scrub(branch)),
    transcriptRef: i.transcript_path,
    workingOn,
    linkItemId,
    pluginVersion: pluginVersion(),
    remoteSessionId: remote.sessionId,
    remote: remote.state,
    name: name ? label(name) || null : null,
    itermSessionId: paneOf(),
  };
}

/**
 * Builds the signal for a hook payload, remembers its repo and posts it, then records what was sent in the session's
 * status file. PostToolUse posts only when the last status sent was not running or is 10 minutes old (the app takes a
 * session that said nothing for 30 minutes as gone quiet, D-063), and does no git call otherwise.
 * Failures are logged, never thrown. "later" when the same signal may go through in a while (see mayWorkLater).
 * `opts.at`: when it happened, for a signal sent later (signal-retry.ts). `opts.timeoutMs`: how long to wait for an answer.
 */
export async function sendSignal(input: unknown, source: string, opts: { at?: string; timeoutMs?: number } = {}): Promise<"sent" | "later" | "no"> {
  try {
    const i = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const sessionId = isSessionId(i.session_id) ? i.session_id : null;
    const last = sessionId ? readLastStatus(sessionId) : null;
    if (i.hook_event_name === "PostToolUse" && last?.status === "running" && Date.now() - Date.parse(last.at) < RUNNING_AGAIN_MS) return "no";
    // Once per session: status files of sessions not seen for 7 days go.
    if (i.hook_event_name === "SessionStart") cleanupStatusFiles();
    const isPrompt = i.hook_event_name === "UserPromptSubmit";
    const signal = signalFromHook(input, undefined, undefined, opts.at ? () => new Date(opts.at!) : undefined, !last?.prompted);
    if (!signal) return "no";
    rememberRepo(signal.placement);
    await createApi().signal(signal, opts.timeoutMs);
    const cwd = typeof i.cwd === "string" && i.cwd ? i.cwd : last?.cwd;
    writeLastStatus(signal.externalId, { status: signal.status, at: signal.at, prompted: !!last?.prompted || isPrompt, ...(cwd ? { cwd } : {}) });
    return "sent";
  } catch (e) {
    // Not sent on purpose (not connected, a refused token, the back-off): already logged where it applies.
    if (e instanceof ApiUnavailable) return mayWorkLater(e) ? "later" : "no";
    log(`${source}: ${e instanceof Error ? e.message : String(e)}`);
    return mayWorkLater(e) ? "later" : "no";
  }
}
