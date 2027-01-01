import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isSessionId } from "./claude-code/paths.ts";
import type { SessionMail, SessionMailPayload } from "./contract.ts";
import { fwdHome } from "./state.ts";

// The mailboxes of the sessions that wait on this computer (D-111): one folder each, named after the session. `waiting` holds the mark
// of the waiter next to the session (wait.sh), which writes `alive` every few seconds; `<when>-<id>.msg` is a message to hand over, the oldest
// first; `<when>-<id>.read` one the session took, until
// fwdbuilder knows. Files, because the waiter is plain sh and one process asks fwdbuilder for all of them (mail.ts).

const root = () => path.join(fwdHome(), "mail");
const boxOf = (sessionId: string) => path.join(root(), sessionId);
/** A waiter that said nothing for this long is gone. */
const GONE_MS = 60_000;
const aliveMs = (sessionId: string): number => { try { return Date.now() - fs.statSync(path.join(boxOf(sessionId), "alive")).mtimeMs; } catch { return Infinity; } };
const MESSAGE = /^\d{13}-([0-9a-f-]{36})\.(msg|read)$/;
/** Like on the server: one not read by then no longer fits what the session asks. */
const EXPIRES_MS = 12 * 60 * 60_000;

/** Claude Code lets background hooks wake a session 8 times (measured on 2.1.358), then not before someone types in it. `wakes` counts them. */
const WAKES_MAX = 8;
const wakes = (sessionId: string): number => { try { return fs.statSync(path.join(boxOf(sessionId), "wakes")).size; } catch { return 0; } };

/** The session waits: its mailbox, and the mark that makes an older waiter stop. Null when Claude Code would no longer wake it. */
export function openMailbox(sessionId: string): { box: string; mark: string } | null {
  if (wakes(sessionId) >= WAKES_MAX) return null;
  const box = boxOf(sessionId), mark = crypto.randomUUID();
  fs.mkdirSync(box, { recursive: true, mode: 0o700 });
  for (const f of safeList(box)) if (f.endsWith(".msg") && Date.now() - Number(f.slice(0, 13)) > EXPIRES_MS) fs.rmSync(path.join(box, f), { force: true });
  fs.writeFileSync(path.join(box, "alive"), ".", { mode: 0o600 });
  fs.writeFileSync(path.join(box, "waiting"), mark, { mode: 0o600 });
  return { box, mark };
}

/** Its waiter stops. A message already here waits for the next stop. Never throws. */
export function stopWaiting(sessionId: unknown): void {
  try { if (isSessionId(sessionId)) fs.rmSync(path.join(boxOf(sessionId), "waiting"), { force: true }); } catch { /* the waiter also stops with Claude Code */ }
}

/** Someone typed in the terminal, or the session was opened or closed: its waiter stops, and it can be woken again. Never throws. */
export function typedHere(sessionId: unknown): void {
  stopWaiting(sessionId);
  try { if (isSessionId(sessionId)) fs.rmSync(path.join(boxOf(sessionId), "wakes"), { force: true }); } catch { /* counted on */ }
}

/** A turn starts. One that a hook or a finished background task started comes as a prompt too, but nobody typed: the wake-ups count on. */
export function turnStarts(input: { session_id?: unknown; prompt?: unknown }): void {
  const typed = !String(input.prompt ?? "").trimStart().startsWith("<task-notification>");
  (typed ? typedHere : stopWaiting)(input.session_id);
}

/**
 * For the waiter's hook: the session stopped, or was just opened (D-121), so what was left from before goes first. Null when it must not
 * wait. Compacting comes as a start too: a waiter that is there stays, and in the middle of a turn none is needed.
 */
export function startMailbox(input: { hook_event_name?: string; session_id: string; source?: unknown }): { box: string; mark: string } | null {
  if (input.hook_event_name === "SessionStart") {
    if (input.source === "compact") return null;
    closeMailbox(input.session_id);
  }
  return openMailbox(input.session_id);
}

/**
 * The session ended: what it didn't read isn't for whoever resumes it later. The end is handled in the background, so with `at`, when it
 * ended, a session that was opened again since keeps its new waiter. Never throws.
 */
export function closeMailbox(sessionId: unknown, at?: string): void {
  if (at && isSessionId(sessionId)) try { if (fs.statSync(path.join(boxOf(sessionId), "waiting")).mtimeMs > Date.parse(at)) return; } catch { /* nothing waits */ }
  typedHere(sessionId);
  if (isSessionId(sessionId)) for (const f of safeList(boxOf(sessionId))) if (f.endsWith(".msg")) try { fs.rmSync(path.join(boxOf(sessionId), f), { force: true }); } catch { /* it expires */ }
}

/** What Claude reads. The words are the person's own, typed while signed in; it says so, and where from. */
export const wrapMessage = (text: string, at: Date): string =>
  `The person you work with sent you this from the Sessions page of fwdbuilder, as if they had typed it here, on ${at.toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })}. If your last question came after that, this isn't its answer:\n\n${text}\n`;

/** What to ask fwdbuilder: the sessions that wait, the messages held here, and those a session took. */
export function mailboxes(): SessionMailPayload {
  const out: SessionMailPayload = { sessions: [], have: [], read: [] };
  let names: string[] = [];
  try { names = fs.readdirSync(root()).filter(isSessionId); } catch { return out; }
  for (const name of names) {
    let files: string[] = [];
    try { files = fs.readdirSync(boxOf(name)); } catch { continue; }
    if (files.includes("waiting") && aliveMs(name) < GONE_MS && out.sessions.length < 100) out.sessions.push(name);
    for (const f of files) {
      const id = MESSAGE.exec(f);
      if (!id) continue;
      if (id[2] === "msg") { if (out.have.length < 100) out.have.push(id[1]); }
      else if (out.read.length < 100) try { out.read.push({ id: id[1], at: fs.statSync(path.join(boxOf(name), f)).ctime.toISOString() }); } catch { /* gone meanwhile */ }
    }
  }
  return out;
}

/** fwdbuilder knows these were read. */
export function forgetRead(ids: string[]): void {
  for (const name of safeList(root())) for (const f of safeList(path.join(root(), name))) {
    const m = MESSAGE.exec(f);
    if (m?.[2] === "read" && ids.includes(m[1])) fs.rmSync(path.join(root(), name, f), { force: true });
  }
}
const safeList = (dir: string): string[] => { try { return fs.readdirSync(dir); } catch { return []; } };

/** Puts a message in its session's mailbox, whole at once: the waiter may look at any moment. */
export function deliver(m: SessionMail): void {
  const at = new Date(m.at), file = `${at.getTime()}-${m.id}.msg`;
  if (!isSessionId(m.externalId) || !MESSAGE.test(file) || !fs.existsSync(boxOf(m.externalId))) return;
  const tmp = path.join(boxOf(m.externalId), `${m.id}.tmp`);
  fs.writeFileSync(tmp, wrapMessage(m.text, at), { mode: 0o600 });
  fs.renameSync(tmp, path.join(boxOf(m.externalId), file));
}

const OLD_MS = 7 * 86_400_000;
/** Mailboxes nobody used for a week go. */
export function sweepMailboxes(now = Date.now()): void {
  for (const name of safeList(root()).filter(isSessionId)) try {
    if (aliveMs(name) > OLD_MS && now - fs.statSync(boxOf(name)).mtimeMs > OLD_MS) fs.rmSync(boxOf(name), { recursive: true, force: true });
  } catch { /* next time */ }
}
