import type { ClaimNotice, Placement, SessionSignal, SignalStatus } from "./contract.ts";
import { gitBranch, gitNoRemote, gitPlacement, gitSaved } from "./claude-code/git.ts";
import { isSessionId, isTranscriptPathForSignal } from "./claude-code/paths.ts";
import { cloudRemoteState, remoteState, type RemoteState } from "./claude-code/remote.ts";
import { sessionName } from "./claude-code/name.ts";
import { ApiUnavailable, createApi, mayWorkLater } from "./api.ts";
import { cleanupStatusFiles, log, readLastStatus, rememberRepo, writeLastStatus } from "./state.ts";
import { scrub } from "./scrub.ts";
import { needsFromReply } from "./needs.ts";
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
/** The line fwdbuilder's Take over buttons put before the marker (D-079). */
const TAKE_OVER = /^fwdbuilder take over: yes\s*$/m;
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
/** One that has a roadmap item says so more often, so it hears soon when someone takes the item over (D-079). */
const HOLDING_AGAIN_MS = 2 * 60_000;
/** A prompt's unsent item is only for the work that prompt started: after this, or a restart, it is dropped. */
const ITEM_WAITS_MS = 10 * 60_000;

/** The roadmap item a prompt starts on, and whether it takes it over. */
export function promptItem(prompt: string): { id: string; takeOver: boolean } | null {
  const id = [...prompt.matchAll(new RegExp(MARKER.source, "gm"))].at(-1)?.[1];
  return id ? { id, takeOver: TAKE_OVER.test(prompt) } : null;
}

/** Hooks have 5 s in all; each git call on the hook path gets 1 s. */
export const HOOK_GIT_TIMEOUT_MS = 1000;
/** Whether the work is saved is a nicety: a slow repo gives "can't tell" rather than a late signal. */
const SAVED_GIT_TIMEOUT_MS = 500;
/** With git already this slow, whether the work is pushed isn't asked: the hook has 5 s in all, and the signal matters more. */
const SAVED_SKIP_AFTER_MS = 1000;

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
  savedOf: (cwd: string) => boolean | null = (cwd) => gitSaved(cwd, SAVED_GIT_TIMEOUT_MS),
): SessionSignal | null {
  if (!input || typeof input !== "object") return null;
  const startedAt = Date.now();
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
  let takeOver = false;
  if (event === "UserPromptSubmit" && typeof i.prompt === "string") {
    const item = promptItem(i.prompt);
    linkItemId = item?.id ?? null;
    takeOver = item?.takeOver ?? false;
    // Only the session's first prompt says what it is about; later prompts are not sent.
    // The person's own words first, else what they pasted; never a tag Claude Code wraps around a paste (firstLine).
    const line = firstPrompt ? firstLine(i.prompt) : null;
    workingOn = line ? label(line) : null;
  }
  // What Claude's last reply asks of the person: only when it stops, and only those short lines (needs.ts).
  const needs = event === "Stop" ? needsFromReply(i.last_assistant_message) : undefined;
  // A reply was there but it isn't clear whether it asks something: said as `saved: null` alone, so an older answer doesn't stand.
  const unclear = event === "Stop" && needs === undefined && typeof i.last_assistant_message === "string" && i.last_assistant_message.trim() !== "";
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
    takeOver,
    ...(needs === undefined ? (unclear ? { saved: null } : {}) : { needs, saved: Date.now() - startedAt < SAVED_SKIP_AFTER_MS ? savedOf(cwd) : null }),
  };
}

/**
 * Builds the signal for a hook payload, remembers its repo and posts it, then records what was sent in the session's
 * status file. PostToolUse posts only when the last status sent was not running or is 10 minutes old, 2 while it has a roadmap item (the app takes a
 * session that said nothing for 30 minutes as gone quiet, D-063), and does no git call otherwise.
 * A prompt's item that didn't get through (signal-retry.ts) goes with the next signal whose answer Claude can read.
 * Failures are logged, never thrown. "later" when the same signal may go through in a while (see mayWorkLater).
 * `opts.onClaim`: called when Claude must hear about a roadmap item (another session has it, or took it over).
 * `opts.reread`: an old reply read again (reread.ts), and whether the session's own work is saved. `opts.onSent`: called with what went through.
 * `opts.at`: when it happened, for a signal sent later (signal-retry.ts). `opts.timeoutMs`: how long to wait for an answer.
 */
export async function sendSignal(input: unknown, source: string, opts: { at?: string; timeoutMs?: number; reread?: { saved: boolean | null }; onSent?: (signal: SessionSignal) => void; onClaim?: (notice: ClaimNotice, sessionId: string) => void } = {}): Promise<"sent" | "later" | "no"> {
  try {
    const i = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const sessionId = isSessionId(i.session_id) ? i.session_id : null;
    const last = sessionId ? readLastStatus(sessionId) : null;
    // A subagent's hook output goes to the subagent: what Claude must hear waits for the main one's.
    const subagent = typeof i.agent_id === "string" && i.agent_id !== "";
    const onClaim = subagent ? undefined : opts.onClaim;
    const waits = last?.item && i.hook_event_name !== "SessionStart" && i.hook_event_name !== "SessionEnd"
      && Date.now() - Date.parse(last.item.at) < ITEM_WAITS_MS ? last.item : undefined;
    const now = !subagent && (waits || last?.untold);
    const again = last?.holding ? HOLDING_AGAIN_MS : RUNNING_AGAIN_MS;
    if (i.hook_event_name === "PostToolUse" && last?.status === "running" && !now && !last.unsentStop && Date.now() - Date.parse(last.at) < again) return "no";
    // Once per session: status files of sessions not seen for 7 days go.
    if (i.hook_event_name === "SessionStart") cleanupStatusFiles();
    const isPrompt = i.hook_event_name === "UserPromptSubmit";
    const signal = signalFromHook(input, undefined, undefined, opts.at ? () => new Date(opts.at!) : undefined, !last?.prompted);
    if (!signal) return "no";
    if (signal.needs !== undefined && signal.saved == null && gitNoRemote(signal.placement.cwd, SAVED_GIT_TIMEOUT_MS)) signal.noRemote = true;
    if (opts.reread) {
      signal.reread = true;
      if (signal.needs !== undefined) signal.saved = opts.reread.saved;
    }
    if (!signal.linkItemId && waits && !subagent && signal.status === "running") {
      signal.linkItemId = waits.id;
      signal.takeOver = waits.takeOver;
    }
    signal.heardItemId = last?.heard ?? null;
    rememberRepo(signal.placement);
    const answer = await createApi().signal(signal, opts.timeoutMs);
    if (answer?.claim) onClaim?.(answer.claim, signal.externalId);
    const cwd = typeof i.cwd === "string" && i.cwd ? i.cwd : last?.cwd;
    writeLastStatus(signal.externalId, { status: signal.status, at: signal.at, prompted: !!last?.prompted || isPrompt, ...(cwd ? { cwd } : {}),
      // The idle reminder and a start say nothing about the reply: a stop still to be sent stays so (signal-retry.ts).
      ...(last?.unsentStop && signal.status === "idle" && i.hook_event_name !== "Stop" ? { unsentStop: last.unsentStop } : {}),
      ...(waits && !signal.linkItemId ? { item: waits } : {}), ...(answer?.holding ? { holding: true } : {}),
      ...(answer?.track ? { track: true } : {}), ...(last?.reminded && !answer?.holding ? { reminded: true } : {}),
      ...(answer?.claim && !onClaim ? { untold: true } : {}),
      ...(answer?.claim?.state === "lost" && onClaim ? { heard: answer.claim.itemId } : {}),
    });
    opts.onSent?.(signal);
    return "sent";
  } catch (e) {
    // Not sent on purpose (not connected, a refused token, the back-off): already logged where it applies.
    if (e instanceof ApiUnavailable) return mayWorkLater(e) ? "later" : "no";
    log(`${source}: ${e instanceof Error ? e.message : String(e)}`);
    return mayWorkLater(e) ? "later" : "no";
  }
}
