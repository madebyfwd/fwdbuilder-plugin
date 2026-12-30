import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Placement } from "./contract.ts";
import type { Checkpoint } from "./claude-code/sessions.ts";

const STALE_MS = 10 * 60 * 1000;

export function fwdHome(): string {
  const dir = process.env.FWDBUILDER_HOME ?? path.join(os.homedir(), ".fwdbuilder");
  ensurePrivateDir(dir);
  return dir;
}

/** Creates the folder and tightens it to 0700 even if it already existed with looser permissions. */
function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
}

export type CheckpointRecord = Checkpoint & { startedAt: string | null };

/** Passes with their own progress (the knowledge backfill) keep checkpoints in a separate folder. */
const checkpointsName = (ns?: string) => (ns ? `checkpoints-${ns}` : "checkpoints");

function checkpointsDir(ns?: string): string {
  const dir = path.join(fwdHome(), checkpointsName(ns));
  ensurePrivateDir(dir);
  return dir;
}

const checkpointFile = (file: string, ns?: string) =>
  path.join(checkpointsDir(ns), `${crypto.createHash("sha256").update(file).digest("hex")}.json`);

/** One file per transcript, only written under that transcript's lock. Only ENOENT means "none yet". */
export function getCheckpointRecord(file: string, ns?: string): CheckpointRecord {
  const target = checkpointFile(file, ns);
  try {
    const c = JSON.parse(fs.readFileSync(target, "utf8"));
    if (!c || typeof c.byte !== "number" || typeof c.line !== "number") throw new Error("malformed checkpoint");
    return { byte: c.byte, line: c.line, startedAt: typeof c.startedAt === "string" ? c.startedAt : null };
  } catch (e: any) {
    if (e?.code === "ENOENT") return { byte: 0, line: 0, startedAt: null };
    log(`checkpoint unreadable (${target}): ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}

/** startedAt is kept from the existing record unless a new one is given. */
export function setCheckpoint(file: string, c: Checkpoint, startedAt?: string | null, ns?: string): void {
  const target = checkpointFile(file, ns);
  const keep = startedAt !== undefined ? startedAt : getCheckpointRecord(file, ns).startedAt;
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ path: file, byte: c.byte, line: c.line, startedAt: keep }), { mode: 0o600 });
  fs.renameSync(tmp, target);
  fs.chmodSync(target, 0o600);
}

/** Clears the main checkpoints, or only those of one namespace. */
export function clearCheckpoints(ns?: string): void {
  fs.rmSync(path.join(fwdHome(), checkpointsName(ns)), { recursive: true, force: true });
}

/**
 * Runs fn under locks/<key>.lock. Returns "locked" if another run holds a fresh lock. fn gets touch() to
 * refresh the lock between chunks so a long run is never mistaken for a stale one; it answers false once another run took the lock
 * (the computer slept past STALE_MS).
 */
export async function withLock<T>(key: string, fn: (touch: () => boolean) => Promise<T>): Promise<T | "locked"> {
  const dir = path.join(fwdHome(), "locks");
  ensurePrivateDir(dir);
  const lock = path.join(dir, `${key.replace(/[^A-Za-z0-9._-]/g, "_")}.lock`);
  const token = `${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
  const create = () => fs.writeFileSync(lock, token, { flag: "wx", mode: 0o600 });
  const ours = () => {
    try {
      return fs.readFileSync(lock, "utf8") === token;
    } catch {
      return false;
    }
  };

  try {
    create();
  } catch (e: any) {
    if (e?.code !== "EEXIST") throw e;
    let age = Infinity;
    try {
      age = Date.now() - fs.statSync(lock).mtimeMs;
    } catch {}
    if (age < STALE_MS) return "locked";
    // Take over: move the stale lock aside (only one racer's rename can succeed), then create fresh.
    const aside = `${lock}.stale.${token}`;
    try {
      fs.renameSync(lock, aside);
    } catch (e2: any) {
      if (e2?.code === "ENOENT") return "locked";
      throw e2;
    }
    let movedAge = Infinity;
    try {
      movedAge = Date.now() - fs.statSync(aside).mtimeMs;
    } catch {}
    if (movedAge < STALE_MS) {
      // We moved a lock that was refreshed or replaced meanwhile: put it back and back off.
      try {
        fs.renameSync(aside, lock);
      } catch {}
      return "locked";
    }
    fs.rmSync(aside, { force: true });
    try {
      create();
    } catch (e3: any) {
      if (e3?.code === "EEXIST") return "locked";
      throw e3;
    }
    if (!ours()) return "locked";
  }
  try {
    return await fn(() => {
      if (!ours()) return false;
      try {
        const now = new Date();
        fs.utimesSync(lock, now, now);
      } catch {}
      return true;
    });
  } finally {
    if (ours()) fs.rmSync(lock, { force: true });
  }
}

/** log.txt is kept near this size: past it, only its newer half is kept. */
const LOG_MAX_BYTES = 1024 * 1024;

/** Append a timestamped line. Error text goes only here, never to the API. */
export function log(msg: string): void {
  try {
    const file = path.join(fwdHome(), "log.txt");
    fs.appendFileSync(file, `${new Date().toISOString()} ${msg}\n`, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    if (fs.statSync(file).size > LOG_MAX_BYTES) trimLog(file);
  } catch {
    // logging must never break the pipeline
  }
}

/** Keeps the last half of the log, from a line start. Through a temp file, so a crash never loses the whole log. */
function trimLog(file: string): void {
  const buf = fs.readFileSync(file);
  const from = buf.indexOf(0x0a, buf.length - Math.floor(LOG_MAX_BYTES / 2));
  if (from < 0) return;
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, buf.subarray(from + 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

const STATUS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Removes session status files (and stray temp files) not touched for 7 days. Never throws. */
export function cleanupStatusFiles(now = Date.now()): void {
  try {
    const dir = path.join(fwdHome(), "status");
    for (const name of fs.readdirSync(dir)) {
      const f = path.join(dir, name);
      try {
        if (now - fs.statSync(f).mtimeMs > STATUS_MAX_AGE_MS) fs.rmSync(f, { force: true });
      } catch {}
    }
  } catch {}
}

const acrossRunFile = () => path.join(fwdHome(), "agent-adds-only");
/**
 * This cloud machine runs an agent across apps (D-085), or an agent's first check (D-086): items go only through the
 * agent's own command, which counts them and asks for evidence, so add-item stays shut. A cloud machine lives for one
 * session, so nothing takes this back. `home`: the agent's folder, to see at the end whether it holds instructions.md.
 */
export function noteAcrossRun(home: { repo: string; folder: string } | null): void {
  try { fs.writeFileSync(acrossRunFile(), JSON.stringify(home), { mode: 0o600 }); } catch { /* the run's rules still say it */ }
}
/** Whether the agent's home folder holds the person's instructions.md; undefined when its repo isn't found from here. */
export function homeInstructions(cwd: string, repoRoot: string | null): boolean | undefined {
  try {
    const home = JSON.parse(fs.readFileSync(acrossRunFile(), "utf8")) as { repo: string; folder: string } | null;
    const name = home?.repo.split("/")[1];
    if (!home || !name) return undefined;
    // Claude's cloud opens several repos side by side, each in a folder with the repo's name, in any case.
    const inside = (dir: string) => fs.readdirSync(dir).filter((n) => n.toLowerCase() === name.toLowerCase()).map((n) => path.join(dir, n));
    // Another owner's repo can have the same name: its remote must be the home.
    const isHome = (dir: string) => { try { return fs.readFileSync(path.join(dir, ".git", "config"), "utf8").toLowerCase().includes(home.repo.toLowerCase()); } catch { return false; } };
    const root = [...(repoRoot ? [repoRoot, ...inside(path.dirname(repoRoot))] : []), cwd, ...inside(cwd)].find(isHome);
    return root ? fs.existsSync(path.join(root, home.folder, "instructions.md")) : undefined;
  } catch { return undefined; }
}
export const isAcrossRunHere = (): boolean => { try { return fs.existsSync(acrossRunFile()); } catch { return false; } };

export type KnownRepo = { repoRoot: string; remote: string | null };

const reposFile = () => path.join(fwdHome(), "repos.json");

/** Repos the plugin has seen, for the app's shipped-work scan. Unreadable or malformed means none. */
export function knownRepos(): KnownRepo[] {
  try {
    const list = JSON.parse(fs.readFileSync(reposFile(), "utf8"));
    if (!Array.isArray(list)) return [];
    return list
      .filter((r) => r && typeof r.repoRoot === "string")
      .map((r) => ({ repoRoot: r.repoRoot, remote: typeof r.remote === "string" ? r.remote : null }));
  } catch {
    return [];
  }
}

/** Adds (or refreshes the remote of) the placement's repo. No repo, no entry. Never throws. */
export function rememberRepo(p: Placement): void {
  if (!p.repoRoot) return;
  try {
    const list = knownRepos();
    const known = list.find((r) => r.repoRoot === p.repoRoot);
    if (known && known.remote === p.remote) return;
    const next = known ? list.map((r) => (r === known ? { repoRoot: p.repoRoot!, remote: p.remote } : r)) : [...list, { repoRoot: p.repoRoot, remote: p.remote }];
    const target = reposFile();
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(tmp, target);
    fs.chmodSync(target, 0o600);
  } catch (e) {
    log(`repos.json: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** `cwd`: the folder the session runs in, for an end sent later. `unsent`: an end noted while posts were paused (ended-sweep.ts). */
export type LastStatus = { status: string; at: string; prompted: boolean; cwd?: string; unsent?: boolean;
  /** The item of a prompt whose signal didn't go through: the next signals carry it until one does, or for 10 minutes after the prompt (D-079). */
  item?: { id: string; takeOver: boolean; at: string };
  /** The session has a roadmap item. */
  holding?: boolean;
  /** fwdbuilder says it should have one (D-099); and Claude was told so, once per task. */
  track?: boolean; reminded?: boolean;
  /** An item Claude was told it lost, not yet confirmed to fwdbuilder. */
  heard?: string;
  /** The last answer had news for Claude that a subagent's hook got: the next main one asks again at once. */
  untold?: boolean;
  /** When the session stopped, while that news still has to reach fwdbuilder (D-090). Gone once the person writes or the session ends. */
  unsentStop?: string;
};

function statusFile(sessionId: string): string {
  const dir = path.join(fwdHome(), "status");
  ensurePrivateDir(dir);
  return path.join(dir, `${crypto.createHash("sha256").update(sessionId).digest("hex")}.json`);
}

/** The status last sent for a session, and whether a prompt was sent; null when nothing was sent yet. Never throws. */
export function readLastStatus(sessionId: string): LastStatus | null {
  try {
    const s = JSON.parse(fs.readFileSync(statusFile(sessionId), "utf8"));
    if (!s || typeof s.status !== "string") return null;
    return {
      status: s.status, at: typeof s.at === "string" ? s.at : "", prompted: s.prompted === true,
      ...(typeof s.cwd === "string" && s.cwd ? { cwd: s.cwd } : {}), ...(s.unsent === true ? { unsent: true } : {}),
      ...(typeof s.item?.id === "string" ? { item: { id: s.item.id, takeOver: s.item.takeOver === true, at: String(s.item.at) } } : {}),
      ...(s.holding === true ? { holding: true } : {}), ...(s.track === true ? { track: true } : {}), ...(s.reminded === true ? { reminded: true } : {}), ...(typeof s.heard === "string" ? { heard: s.heard } : {}), ...(s.untold === true ? { untold: true } : {}),
      ...(typeof s.unsentStop === "string" ? { unsentStop: s.unsentStop } : {}),
    };
  } catch {
    return null;
  }
}

/** Records the status just sent for a session. Never throws. */
export function writeLastStatus(sessionId: string, s: LastStatus): void {
  try {
    const target = statusFile(sessionId);
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
    fs.renameSync(tmp, target);
    fs.chmodSync(target, 0o600);
  } catch (e) {
    log(`status file: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const githubHintFile = () => path.join(fwdHome(), "github-hint-day.txt");

/** The local day (YYYY-MM-DD) the GitHub login was last sent, or null. Never throws. */
export function readGithubHintDay(): string | null {
  try {
    return fs.readFileSync(githubHintFile(), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/** Records the day the GitHub login was last sent. Never throws. */
export function writeGithubHintDay(day: string): void {
  try {
    fs.writeFileSync(githubHintFile(), day, { mode: 0o600 });
    fs.chmodSync(githubHintFile(), 0o600);
  } catch (e) {
    log(`github hint day: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function updateFailedFile(appId: string): string {
  const dir = path.join(fwdHome(), "update-failed");
  ensurePrivateDir(dir);
  return path.join(dir, `${crypto.createHash("sha256").update(appId).digest("hex")}.txt`);
}

/** When writing an app's Update last failed, or null. Never throws. */
export function readUpdateFailedAt(appId: string): Date | null {
  try {
    const at = new Date(fs.readFileSync(updateFailedFile(appId), "utf8").trim());
    return Number.isNaN(at.getTime()) ? null : at;
  } catch {
    return null;
  }
}

/** Records a failed Update for an app, or clears it (null) after a success. Never throws. */
export function writeUpdateFailedAt(appId: string, at: Date | null): void {
  try {
    const target = updateFailedFile(appId);
    if (at === null) fs.rmSync(target, { force: true });
    else fs.writeFileSync(target, at.toISOString(), { mode: 0o600 });
  } catch (e) {
    log(`update failed marker: ${e instanceof Error ? e.message : String(e)}`);
  }
}
