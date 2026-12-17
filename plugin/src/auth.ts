import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fwdHome, log } from "./state.ts";

// Where the plugin posts, and with which token (spec §5.5, finding S-6).
// auth.json (0600, in the 0700 home folder) holds { apiUrl, token?, local?, spaceName? }, written by /fwdbuilder:connect.
// connection.json holds the hook path's own state: the back-off after a failed post, a refused token, and the day
// "not connected" was last logged. Neither file ever reaches the server, and the token never reaches the log.

export const DEFAULT_API_URL = "https://app.fwdbuilder.com";
export const LOCAL_API_URL = "http://localhost:3100";
const DEFAULT_HOST = new URL(DEFAULT_API_URL).hostname;
/** fwdbuilder's own addresses: the app, and the public site where plugins before 0.8.2 connected (D-027). */
const FWDBUILDER_HOSTS = [DEFAULT_HOST, "fwdbuilder.com"];
/** After a failed or timed-out post, the hook path skips posts for this long. */
export const BACKOFF_MS = 60_000;

export type Auth = { apiUrl: string; token: string | null; local?: boolean; spaceName?: string };

const authFile = () => path.join(fwdHome(), "auth.json");
const stateFile = () => path.join(fwdHome(), "connection.json");

const tempFor = (target: string) => `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;

/** Writes JSON through a temp file and a rename, so a crash never leaves half a file. 0600. A failed write leaves no temp file. */
function writePrivateJson(target: string, value: unknown): void {
  const tmp = tempFor(target);
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, target);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  fs.chmodSync(target, 0o600);
}

/**
 * Like writePrivateJson, but never replaces a file that exists: the whole temp file is linked into place, which fails
 * when the target is there already. False when it was.
 */
function createPrivateJson(target: string, value: unknown): boolean {
  const tmp = tempFor(target);
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
    fs.linkSync(tmp, target);
    return true;
  } catch (e: any) {
    if (e?.code === "EEXIST") return false;
    throw e;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const TEMP_MAX_AGE_MS = 60 * 60_000;

/** Removes auth.json and connection.json temp files a crash left behind, once they are an hour old. Never throws. */
export function sweepStaleTemps(now = Date.now()): void {
  try {
    const home = fwdHome();
    for (const name of fs.readdirSync(home)) {
      if (!/^(auth|connection)\.json\..+\.tmp$/.test(name)) continue;
      const f = path.join(home, name);
      try {
        if (now - fs.statSync(f).mtimeMs > TEMP_MAX_AGE_MS) fs.rmSync(f, { force: true });
      } catch {}
    }
  } catch {}
}

// ---- connection state ----

type ConnState = {
  /** The first run of 0.8.0 checked once for an older install (see readAuth). */
  migrationChecked?: boolean;
  /** Epoch ms until which the hook path skips posts. */
  skipUntil?: number;
  /** Fingerprint of the address + token the server refused (401): posting stops until that changes. */
  refused?: string;
  /** Fingerprint of the address + placeholder fwdbuilder accepted in this cloud session (D-066). */
  cloudAccepted?: string;
  /** Local day (YYYY-MM-DD) "not connected" was last logged. */
  notConnectedDay?: string;
};

function readState(): ConnState {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(), "utf8"));
    return s && typeof s === "object" ? (s as ConnState) : {};
  } catch {
    return {};
  }
}

/** Merges `patch` into connection.json. Never throws: the state only saves work, it is never needed. */
function updateState(patch: Partial<Record<keyof ConnState, unknown>>): void {
  try {
    const next: Record<string, unknown> = { ...readState() };
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    writePrivateJson(stateFile(), next);
  } catch (e) {
    log(`connection state: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fingerprint = (base: string, token: string) => crypto.createHash("sha256").update(`${base}\n${token}`).digest("hex").slice(0, 32);

// ---- auth.json ----

/** State an older plugin (before 0.8.0, which always posted to the local server) leaves behind. */
function olderInstall(home: string): boolean {
  return fs.existsSync(path.join(home, "checkpoints")) || fs.existsSync(path.join(home, "log.txt"));
}

/**
 * The saved connection, or null when this computer isn't connected. With no auth.json, the first call ever checks once
 * for an older install: one keeps posting to the local server (auth.json is written as local), a brand-new one stays
 * not connected. The check is recorded, so log lines written later never count as an older install.
 */
export function readAuth(): Auth | null {
  let raw: string;
  try {
    raw = fs.readFileSync(authFile(), "utf8");
  } catch (e: any) {
    if (e?.code !== "ENOENT") return null;
    return migrateOnce();
  }
  try {
    const a = JSON.parse(raw);
    if (!a || typeof a.apiUrl !== "string") return null;
    return {
      apiUrl: a.apiUrl,
      token: typeof a.token === "string" && a.token ? a.token : null,
      ...(a.local === true && { local: true }),
      ...(typeof a.spaceName === "string" && { spaceName: a.spaceName }),
    };
  } catch {
    return null;
  }
}

/**
 * The one-time check for an older install (see readAuth). The local auth.json is created only if none exists, so a
 * connect that wrote one meanwhile is never replaced; then that one is read. `beforeWrite` is a test seam.
 */
export function migrateOnce(beforeWrite?: () => void): Auth | null {
  const state = readState();
  if (state.migrationChecked) return null;
  const older = olderInstall(fwdHome());
  let migrated = false;
  if (older) {
    try {
      beforeWrite?.();
      migrated = createPrivateJson(authFile(), { apiUrl: LOCAL_API_URL, local: true });
      if (migrated) log(`wrote auth.json for the local server (${LOCAL_API_URL}), as this computer used it before 0.8.0`);
    } catch (e) {
      log(`auth.json: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }
  updateState({ migrationChecked: true });
  if (older && !migrated) return readAuth();
  return migrated ? { apiUrl: LOCAL_API_URL, token: null, local: true } : null;
}

/** Saves the connection (0600, folder 0700) and clears a refused token's stop and any back-off. */
export function saveAuth(a: Auth): void {
  const value: Record<string, unknown> = { apiUrl: a.apiUrl };
  if (a.token) value.token = a.token;
  if (a.local) value.local = true;
  if (a.spaceName) value.spaceName = a.spaceName;
  writePrivateJson(authFile(), value);
  updateState({ refused: undefined, skipUntil: undefined, migrationChecked: true });
}

// ---- host rules (S-6) ----

export function isLoopbackHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
}

const allowedHosts = () =>
  (process.env.FWDBUILDER_ALLOW_HOST ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);

/**
 * Whether the plugin may post to `url`: loopback (http or https), else https to fwdbuilder's own hosts or one named in
 * FWDBUILDER_ALLOW_HOST (comma-separated host names). Plain http to anything else is always refused.
 */
export function checkApiUrl(url: string): { ok: true; base: string } | { ok: false; detail: string } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, detail: "the API address isn't a URL" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, detail: `${u.protocol} isn't http or https` };
  if (u.username || u.password) return { ok: false, detail: "the API address must not hold a user name or password" };
  const base = u.origin;
  if (isLoopbackHost(u.hostname)) return { ok: true, base };
  if (u.protocol !== "https:") return { ok: false, detail: `plain http to ${u.hostname} (only this computer may use http)` };
  const host = u.hostname.toLowerCase();
  if (FWDBUILDER_HOSTS.includes(host) || allowedHosts().includes(host)) return { ok: true, base };
  return { ok: false, detail: `${host} isn't ${DEFAULT_HOST} (name it in FWDBUILDER_ALLOW_HOST to allow it)` };
}

// ---- cloud sessions (D-065) ----

/** A Claude Code cloud session: Claude Code sets CLAUDE_CODE_REMOTE to "true" there. */
export const isCloudSession = (env: Record<string, string | undefined> = process.env): boolean => env.CLAUDE_CODE_REMOTE === "true";

/**
 * What a cloud session without auth.json sends as its token. The person saves their real cloud key once, as a network
 * secret for app.fwdbuilder.com on their Claude cloud environment; the environment's proxy puts it in place of this
 * placeholder, so the key never sits in the container. Until fwdbuilder accepts it, a cloud session sends only an empty
 * key check (D-066), about once a minute while in use: a key saved after the session started is picked up, and someone without
 * one sends nothing about their session.
 */
export const CLOUD_TOKEN_PLACEHOLDER = "fwdbuilder-cloud-key";

export type Resolved =
  | { ok: true; base: string; token: string | null }
  | { ok: false; reason: "not-connected" | "refused-host"; detail: string };

/**
 * Where to post: `explicit` (tests), else FWDBUILDER_API_URL, else auth.json's apiUrl, else not connected. The token
 * goes only to the address it was saved for, and only when that address passes the host rules. Anything but this computer
 * without a token counts as not connected, except in a cloud session with no auth.json, which posts to app.fwdbuilder.com
 * (or FWDBUILDER_API_URL) with CLOUD_TOKEN_PLACEHOLDER for its proxy to replace.
 */
export function resolveApi(explicit?: string): Resolved {
  const auth = readAuth();
  // A cloud session has no auth.json (its container starts fresh): it posts to fwdbuilder with the proxy's key.
  const cloud = !auth && isCloudSession();
  const url = explicit ?? process.env.FWDBUILDER_API_URL ?? auth?.apiUrl ?? (cloud ? DEFAULT_API_URL : undefined);
  if (!url) return { ok: false, reason: "not-connected", detail: "this computer isn't connected to fwdbuilder" };
  const checked = checkApiUrl(url);
  if (!checked.ok) return { ok: false, reason: "refused-host", detail: checked.detail };
  const saved = auth ? checkApiUrl(auth.apiUrl) : null;
  const token = auth?.token && saved?.ok && saved.base === checked.base ? auth.token : cloud ? CLOUD_TOKEN_PLACEHOLDER : null;
  if (!token && !isLoopbackHost(new URL(checked.base).hostname)) {
    return { ok: false, reason: "not-connected", detail: `this computer has no token for ${checked.base}` };
  }
  return { ok: true, base: checked.base, token };
}

export type Blocked = "not-connected" | "refused-host" | "unauthorized" | "cloud-key" | "backoff";

/** Why a post can't go now, or null when it can. `honorBackoff` false: a person's own command doesn't wait out the pause. */
export function postBlock(target: Resolved, honorBackoff = true, now = Date.now()): Blocked | null {
  if (!target.ok) return target.reason;
  const state = readState();
  if (target.token && state.refused === fingerprint(target.base, target.token)) return "unauthorized";
  if (state.skipUntil !== undefined) {
    // A pause is at most BACKOFF_MS from now. Anything else (past, far future, not a number) is no pause: clear it.
    const left = typeof state.skipUntil === "number" ? state.skipUntil - now : NaN;
    if (!(left > 0 && left <= BACKOFF_MS)) updateState({ skipUntil: undefined });
    else if (honorBackoff) return "backoff";
  }
  return null;
}

/** A post failed or timed out (or the server was busy): the hook path skips posts for about 60 s. */
export function recordFailedPost(now = Date.now()): void {
  updateState({ skipUntil: now + BACKOFF_MS });
}

/** How long until a post can go, in ms: what is left of the pause after a failed post, or 0. Null when waiting won't help (not connected, a refused token). */
export function pauseLeft(now = Date.now()): number | null {
  const blocked = postBlock(resolveApi(), true, now);
  if (blocked !== "backoff") return blocked === null ? 0 : null;
  const until = readState().skipUntil;
  return typeof until === "number" ? Math.max(0, until - now) : 0;
}

/** The server refused the token (401): stop posting until the next connect, with one log line. */
export function recordRefusedToken(base: string, token: string): void {
  const fp = fingerprint(base, token);
  if (readState().refused === fp) return;
  updateState({ refused: fp });
  log(`fwdbuilder refused this computer's token (401), so posting stopped. Run /fwdbuilder:connect to connect again.`);
}

/** Whether this post must wait for a key check: a cloud session's placeholder that fwdbuilder hasn't accepted yet. */
export function needsCloudCheck(base: string, token: string | null): boolean {
  return token === CLOUD_TOKEN_PLACEHOLDER && readState().cloudAccepted !== fingerprint(base, token);
}

/** fwdbuilder accepted the cloud key: this session posts without asking again, until a post is refused. */
export function recordCloudAccepted(base: string): void {
  updateState({ cloudAccepted: fingerprint(base, CLOUD_TOKEN_PLACEHOLDER) });
}

/**
 * fwdbuilder didn't accept the cloud key (none saved yet, or it was disconnected). Not the lasting stop of
 * recordRefusedToken: the placeholder stays the same when the person saves a key, so the next check is after the back-off.
 */
export function recordCloudRefused(): void {
  const day = localDay();
  if (readState().notConnectedDay !== day) log("no cloud key accepted by fwdbuilder, so nothing is sent; checking again every minute while the session is used");
  updateState({ cloudAccepted: undefined, skipUntil: Date.now() + BACKOFF_MS, notConnectedDay: day });
}

/**
 * For the hooks, before doing anything: true when a post can go now. Not connected (or a refused address) logs one
 * line a day; a refused token or the back-off log nothing more.
 */
export function hookCanPost(): boolean {
  sweepStaleTemps();
  try {
    const target = resolveApi();
    const blocked = postBlock(target);
    if (!blocked) return true;
    if (!target.ok) {
      const day = localDay();
      if (readState().notConnectedDay !== day) {
        updateState({ notConnectedDay: day });
        log(target.reason === "not-connected"
          ? `not connected (${target.detail}); hooks do nothing until you run /fwdbuilder:connect`
          : `not posting: ${target.detail}`);
      }
    }
    return false;
  } catch (e) {
    log(`connection check: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}
